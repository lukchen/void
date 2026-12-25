import { z } from 'zod'
import { indexEntity, resolveEntity } from '../vector/service.js'
import type { ToolContext } from './execute.js'
import { ToolError } from './execute.js'
import type { ToolDefinition } from './generate.js'

// Item 3.3: 1.7 built resolveEntity/indexEntity as plain TypeScript
// functions, callable only from code in this repo. Rule 4 says the AI
// never writes SQL against the core tables — it calls tools generated
// from the catalog — so until these are exposed as tools, the external
// AI driving ingestion (pre-Stage-7) has no way to use entity resolution
// at all. Two fixed tools, not generated per entity type (same reasoning
// as batch_create, item 3.2): resolution isn't a per-entity-type CRUD
// operation, it's one mechanism that works the same way for any of them.

const resolveEntityInput = z.object({
  entity_type_key: z.string(),
  text: z.string().min(1),
  limit: z.number().int().positive().max(20).optional(),
})

const indexEntityInput = z.object({
  entity_type_key: z.string(),
  entity_id: z.string(),
  field_key: z.string(),
  text: z.string().min(1),
})

export const RESOLVE_ENTITY_TOOL_DEFINITION: ToolDefinition = {
  name: 'resolve_entity',
  entityTypeKey: '*',
  operation: 'read',
  description:
    'Given free text (e.g. a name read off an invoice), return existing rows of one entity type ranked by how likely they mean the same thing, with a similarity score. Never creates or merges anything — a low-confidence result is a decision for the caller to make, not an automatic action. To act on a match, create the row normally and reuse its id, or record a merge by creating an entity_alias (item 1.7).',
  inputSchema: {
    type: 'object',
    properties: {
      entity_type_key: { type: 'string', description: 'Which entity type to search among (e.g. "ingredient")' },
      text: { type: 'string', description: 'The free-text name to resolve' },
      limit: { type: 'number', description: 'Max candidates to return (default 5)' },
    },
    required: ['entity_type_key', 'text'],
  },
}

export const INDEX_ENTITY_TOOL_DEFINITION: ToolDefinition = {
  name: 'index_entity',
  entityTypeKey: '*',
  operation: 'create',
  description:
    'Make one field of one existing row resolvable by resolve_entity — embeds the given text and stores it against (entity_type_key, entity_id, field_key). Not automatic on create_<entity_type>/batch_create: call this explicitly for whichever field is worth matching against later (usually a name field).',
  inputSchema: {
    type: 'object',
    properties: {
      entity_type_key: { type: 'string', description: 'The entity type the row belongs to' },
      entity_id: { type: 'string', description: 'The row\'s id' },
      field_key: { type: 'string', description: 'Which field this text came from (e.g. "name_zh")' },
      text: { type: 'string', description: 'The text to index' },
    },
    required: ['entity_type_key', 'entity_id', 'field_key', 'text'],
  },
}

async function requireEntityType(ctx: ToolContext, entityTypeKey: string) {
  const entityType = await ctx.catalog.getEntityType(entityTypeKey)
  if (!entityType) throw new ToolError(`no entity type "${entityTypeKey}" in the catalog`)
  return entityType
}

export async function executeResolveEntity(ctx: ToolContext, input: Record<string, unknown>) {
  const parsed = resolveEntityInput.parse(input)
  await requireEntityType(ctx, parsed.entity_type_key)
  return resolveEntity(ctx.db, ctx.tenantId, parsed.entity_type_key, parsed.text, parsed.limit)
}

export async function executeIndexEntity(ctx: ToolContext, input: Record<string, unknown>) {
  const parsed = indexEntityInput.parse(input)
  await requireEntityType(ctx, parsed.entity_type_key)
  await indexEntity(ctx.db, ctx.tenantId, parsed.entity_type_key, parsed.entity_id, parsed.field_key, parsed.text)
  return { status: 'indexed' as const }
}
