import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { changeRecords } from '../db/schema.js'
import { describeChanges } from '../entities/describe.js'
import { ToolError, type ToolContext } from './execute.js'
import type { ToolDefinition } from './generate.js'

// Item 3.17: "what happened to the changes it proposed (pending,
// approved, rejected)" — an AI working on its own needs to check back on
// what it already sent in, the same way a human will once 3.13 builds
// the queue page. Reads `change_records` directly: there's no catalog
// entity type for it (it isn't business data), so this is a fixed tool
// like batch_create/resolve_entity, not a generated one.

const listChangesInput = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'undone']).optional(),
  entity_type_key: z.string().optional(),
  proposed_by: z.string().optional(),
  limit: z.coerce.number().int().positive().max(200).default(50),
})

export const LIST_CHANGES_TOOL_DEFINITION: ToolDefinition = {
  name: 'list_changes',
  entityTypeKey: '*',
  operation: 'search',
  description:
    'List change records for this business, newest first — what happened to a write after it was proposed (pending, approved, rejected, undone). Optionally filter by status, entity_type_key or proposed_by.',
  inputSchema: {
    type: 'object',
    properties: {
      status: { type: 'string', description: 'One of "pending", "approved", "rejected", "undone"' },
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
