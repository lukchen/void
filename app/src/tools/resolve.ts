import { z } from 'zod'
import { type EntityNames, labelOf, loadEntityNames, NAME_FIELD_KEYS } from '../entities/names.js'
import { GraphLayer } from '../graph/service.js'
import { resolveByName } from '../vector/resolve-names.js'
import { indexEntity } from '../vector/service.js'
import { writeRegistry } from '../writer/registry.js'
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
    'Given free text (e.g. a name read off an invoice), return existing rows of one entity type ranked by how likely they mean the same thing, with a similarity score. Every name already in the database is searchable, nothing has to be indexed first. `method` says whether meaning was compared or only spelling. Never creates or merges anything — a low-confidence result is a decision for the caller to make, not an automatic action. To act on a match, create the row normally and reuse its id, or record a merge by creating an entity_alias (item 1.7).',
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
    'Make extra text about one existing row findable by resolve_entity. Names never need this — they are indexed automatically; use it for other text worth matching on, such as the product description on an invoice.',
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

// Core rows and rows of a user-defined type (graph layer) resolve alike.
async function loadNames(ctx: ToolContext, entityTypeKey: string): Promise<Map<string, EntityNames>> {
  if (entityTypeKey in writeRegistry) return loadEntityNames(ctx.db, ctx.tenantId, entityTypeKey)
  const nodes = await new GraphLayer(ctx.pool, ctx.tenantId).findNodesByLabel(entityTypeKey)
  return new Map(
    nodes.map((node) => {
      const names = Object.fromEntries(
        Object.entries(node.properties).filter((entry): entry is [string, string] => NAME_FIELD_KEYS.has(entry[0]) && typeof entry[1] === 'string' && entry[1] !== ''),
      )
      return [node.nodeId, { id: node.nodeId, names, label: labelOf(names) }]
    }),
  )
}

export async function executeResolveEntity(ctx: ToolContext, input: Record<string, unknown>) {
  const parsed = resolveEntityInput.parse(input)
  await requireEntityType(ctx, parsed.entity_type_key)
  const rows = await loadNames(ctx, parsed.entity_type_key)
  return resolveByName(ctx.db, ctx.tenantId, parsed.entity_type_key, rows, parsed.text, parsed.limit)
}

export async function executeIndexEntity(ctx: ToolContext, input: Record<string, unknown>) {
  const parsed = indexEntityInput.parse(input)
  await requireEntityType(ctx, parsed.entity_type_key)
  await indexEntity(ctx.db, ctx.tenantId, parsed.entity_type_key, parsed.entity_id, parsed.field_key, parsed.text)
  return { status: 'indexed' as const }
}
