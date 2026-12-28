import { and, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { changeRecords, provenance } from '../db/schema.js'
import { describeChanges } from '../entities/describe.js'
import { Writer } from '../writer/service.js'
import { ToolError, toToolError, type ToolContext } from './execute.js'
import type { ToolDefinition } from './generate.js'

// Item 3.17: "what happened to the changes it proposed (pending,
// approved, rejected)" — an AI working on its own needs to check back on
// what it already sent in, the same way a human will once 3.13 builds
// the queue page. Reads `change_records` directly: there's no catalog
// entity type for it (it isn't business data), so this is a fixed tool
// like batch_create/resolve_entity, not a generated one.

const listChangesInput = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'undone', 'withdrawn']).optional(),
  entity_type_key: z.string().optional(),
  proposed_by: z.string().optional(),
  limit: z.coerce.number().int().positive().max(200).default(50),
})

export const LIST_CHANGES_TOOL_DEFINITION: ToolDefinition = {
  name: 'list_changes',
  entityTypeKey: '*',
  operation: 'search',
  description:
    'List change records for this business, newest first — what happened to a write after it was proposed (pending, approved, rejected, undone, or withdrawn — see withdraw_changes). Optionally filter by status, entity_type_key or proposed_by.',
  inputSchema: {
    type: 'object',
    properties: {
      status: { type: 'string', description: 'One of "pending", "approved", "rejected", "undone", "withdrawn"' },
      entity_type_key: { type: 'string', description: 'Only changes to this entity type' },
      proposed_by: { type: 'string', description: 'Only changes proposed by this identifier (e.g. this caller\'s own)' },
      limit: { type: 'number', description: 'Max rows to return (default 50, max 200)' },
    },
    required: [],
  },
}

export async function executeListChanges(ctx: ToolContext, input: Record<string, unknown>) {
  const { records, labels } = await listChangeRecords(ctx, input)
  // Item 3.31: say what each change is about by name — the row's own, and
  // whatever its ids refer to.
  return records.map((record) => {
    const names: Record<string, string> = {}
    const own = labels.get(record.rowId)
    if (own) names.row = own
    for (const [key, value] of Object.entries(record.patch as Record<string, unknown>)) {
      const label = typeof value === 'string' ? labels.get(value) : undefined
      if (label) names[key] = label
    }
    return { ...record, names }
  })
}

// Item 3.47: an AI retracting its own pending proposals before the owner
// decides on them — e.g. a stale batch of prices from an old document,
// about to be replaced by a fresh read of the same menu. Scoped to
// `status = 'pending'` and `proposed_by = ` this same caller no matter
// what filters are given (Writer.withdraw's own check repeats this at
// the row level, but filtering here first means a caller's filters can
// never even see another caller's pending work).
const withdrawChangesInput = z.object({
  id: z.string().uuid().optional(),
  entity_type_key: z.string().optional(),
  raw_file_id: z.string().uuid().optional(),
})

export const WITHDRAW_CHANGES_TOOL_DEFINITION: ToolDefinition = {
  name: 'withdraw_changes',
  entityTypeKey: '*',
  operation: 'update',
  description:
    'Withdraw this caller\'s own pending proposals before the owner decides on them — by the change\'s own id, by entity_type_key, or by the raw_file they were read from (combine filters to narrow further; at least one is required). Only ever matches changes this same caller proposed, and only while still pending — withdrawing is not a decision about data in force, so rule 8 is untouched. Call this before re-proposing a value already proposed, so the owner never sees both the stale one and the new one. 撤回自己还没被决定的提议，不影响正生效的数据；不能撤回别人提议的。',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Withdraw exactly this one change (its own id, not the id of the row it is about)' },
      entity_type_key: { type: 'string', description: 'Withdraw every matching pending change of this entity type' },
      raw_file_id: { type: 'string', description: 'Withdraw every matching pending change whose value was read from this file' },
    },
    required: [],
  },
}

export async function executeWithdrawChanges(ctx: ToolContext, input: Record<string, unknown>) {
  const parsed = withdrawChangesInput.safeParse(input)
  if (!parsed.success) throw new ToolError(parsed.error.message)
  const { id, entity_type_key: entityTypeKey, raw_file_id: rawFileId } = parsed.data
  if (!id && !entityTypeKey && !rawFileId) throw new ToolError('give at least one of id, entity_type_key or raw_file_id')

  const proposedBy = ctx.actorId ?? 'ai'
  const conditions = [eq(changeRecords.tenantId, ctx.tenantId), eq(changeRecords.status, 'pending'), eq(changeRecords.proposedBy, proposedBy)]
  if (id) conditions.push(eq(changeRecords.id, id))
  if (entityTypeKey) conditions.push(eq(changeRecords.entityTypeKey, entityTypeKey))
  if (rawFileId) {
    conditions.push(
      sql`${changeRecords.patch} ->> 'provenance_id' IN (SELECT ${provenance.id}::text FROM ${provenance} WHERE ${provenance.tenantId} = ${ctx.tenantId} AND ${provenance.rawFileId} = ${rawFileId})`,
    )
  }

  const matches = await ctx.db
    .select({ id: changeRecords.id })
    .from(changeRecords)
    .where(and(...conditions))

  const writer = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
  const now = new Date()
  const results: Array<{ id: string; status: 'ok' | 'error'; error?: string }> = []
  for (const match of matches) {
    try {
      await writer.withdraw(match.id, proposedBy, now)
      results.push({ id: match.id, status: 'ok' })
    } catch (error) {
      // A race with another decision on the same record between the
      // select above and this withdraw — the rest of the batch still goes
      // through.
      results.push({ id: match.id, status: 'error', error: toToolError(error).message })
    }
  }
  return { withdrawn: results.filter((r) => r.status === 'ok').length, results }
}

// Shared by the tool above and the Pending page (GET /change-records).
export async function listChangeRecords(ctx: Pick<ToolContext, 'db' | 'tenantId' | 'catalog'>, input: Record<string, unknown>) {
  const parsed = listChangesInput.safeParse(input)
  if (!parsed.success) throw new ToolError(parsed.error.message)
  const { status, entity_type_key: entityTypeKey, proposed_by: proposedBy, limit } = parsed.data

  const conditions = [eq(changeRecords.tenantId, ctx.tenantId)]
  if (status) conditions.push(eq(changeRecords.status, status))
  if (entityTypeKey) conditions.push(eq(changeRecords.entityTypeKey, entityTypeKey))
  if (proposedBy) conditions.push(eq(changeRecords.proposedBy, proposedBy))

  const records = await ctx.db
    .select()
    .from(changeRecords)
    .where(and(...conditions))
    .orderBy(desc(changeRecords.proposedAt))
    .limit(limit)

  return { records, labels: await describeChanges(ctx.db, ctx.tenantId, ctx.catalog, records) }
}
