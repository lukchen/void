import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { changeRecords } from '../db/schema.js'
import { groupBy, loadEntityNames, loadRefNames } from '../entities/names.js'
import { ToolError, type ToolContext } from './execute.js'
import type { ToolDefinition } from './generate.js'

// Item 3.17: "what happened to the changes it proposed (pending,
// approved, rejected)" — an AI working on its own needs to check back on
// what it already sent in, the same way a human will once 3.13 builds
// the queue page. Reads `change_records` directly: there's no catalog
// entity type for it (it isn't business data), so this is a fixed tool
// like batch_create/resolve_entity, not a generated one.
type ChangeRecord = typeof changeRecords.$inferSelect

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

  // Item 3.31: say what each change is about by name — the row's own, and
  // whatever its ids refer to.
  const names = new Map<ChangeRecord, Record<string, string>>()
  for (const [key, group] of groupBy(records, (record) => record.entityTypeKey)) {
    const entityType = await ctx.catalog.getEntityType(key)
    if (!entityType) continue
    const [rowNames, refNames] = await Promise.all([
      loadEntityNames(ctx.db, ctx.tenantId, key, group.map((record) => record.rowId)),
      loadRefNames(ctx.db, ctx.tenantId, entityType.fields, group.map((record) => record.patch as Record<string, unknown>)),
    ])
    group.forEach((record, i) => {
      const own = rowNames.get(record.rowId)?.label
      names.set(record, { ...(own ? { row: own } : {}), ...refNames[i] })
    })
  }
  return records.map((record) => ({ ...record, names: names.get(record) ?? {} }))
}
