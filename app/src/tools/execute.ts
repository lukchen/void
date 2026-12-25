import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import type { Catalog, EntityTypeRecord, FieldRecord } from '../catalog/service.js'
import { GraphLayer, type GraphNode } from '../graph/service.js'
import { idColumn, resolveTable, tenantIdColumn, toColumnValues, writeRegistry } from '../writer/registry.js'
import { Writer } from '../writer/service.js'
import type { ToolOperation } from './generate.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

export interface ToolContext {
  db: Database
  pool: Pool
  tenantId: string
  catalog: Catalog
}

const OPERATIONS: ToolOperation[] = ['create', 'read', 'update', 'search']

function parseToolName(toolName: string): { operation: ToolOperation; entityTypeKey: string } {
  for (const operation of OPERATIONS) {
    const prefix = `${operation}_`
    if (toolName.startsWith(prefix)) return { operation, entityTypeKey: toolName.slice(prefix.length) }
  }
  throw new ToolError(`unrecognized tool "${toolName}"`)
}

// Tool input always arrives as JSON (it's HTTP), so a catalog field typed
// `date` comes in as an ISO string and a `binary` field (item 3.1 — e.g.
// raw_file.content) comes in as a base64 string — Drizzle's timestamp and
// bytea columns need an actual Date / Buffer. Coerce by catalog type here,
// the one place that knows it, rather than pushing this onto every caller
// of Writer.
// Item 3.4: '__low_confidence__'/'__confidence_note__' are meta fields on
// every create/update tool (tools/generate.ts), not catalog fields — pull
// them out before the patch is built so they never reach `toColumnValues`,
// and hand them to Writer.propose as its own confidence signal.
export function extractConfidenceSignal(input: Record<string, unknown>): {
  rest: Record<string, unknown>
  lowConfidence?: boolean
  confidenceNote?: string
} {
  const { __low_confidence__, __confidence_note__, ...rest } = input
  return {
    rest,
    lowConfidence: typeof __low_confidence__ === 'boolean' ? __low_confidence__ : undefined,
    confidenceNote: typeof __confidence_note__ === 'string' ? __confidence_note__ : undefined,
  }
}

export function coerceFieldTypes(fields: FieldRecord[], patch: Record<string, unknown>): Record<string, unknown> {
  const coerced = { ...patch }
  for (const field of fields) {
    const value = coerced[field.key]
    if (field.type === 'date' && typeof value === 'string') coerced[field.key] = new Date(value)
    if (field.type === 'binary' && typeof value === 'string') coerced[field.key] = Buffer.from(value, 'base64')
  }
  return coerced
}

// The dispatcher every generated tool call goes through — no tool here
// ever accepts or runs raw SQL (rule 4); a core-table entity routes
// through Writer (so create/update land in `pending` per their catalog
// risk tier, rule 8) or a direct typed read; a graph-layer entity (one
// with no table in writeRegistry) routes through GraphLayer instead.
export async function executeTool(ctx: ToolContext, toolName: string, input: Record<string, unknown>): Promise<unknown> {
  // 'batch_create' (item 3.2) and 'resolve_entity'/'index_entity' (item
  // 3.3) are fixed tools, not generated per entity type, so none matches
  // parseToolName's <operation>_<entity_type_key> convention — dispatched
  // here by exact name instead. Dynamic imports avoid a static circular
  // dependency (both modules import from this one).
  if (toolName === 'batch_create') {
    const { executeBatchCreate } = await import('./batch.js')
    return executeBatchCreate(ctx, input)
  }
  if (toolName === 'resolve_entity') {
    const { executeResolveEntity } = await import('./resolve.js')
    return executeResolveEntity(ctx, input)
  }
  if (toolName === 'index_entity') {
    const { executeIndexEntity } = await import('./resolve.js')
    return executeIndexEntity(ctx, input)
  }

  const { operation, entityTypeKey } = parseToolName(toolName)

  const entityType = await ctx.catalog.getEntityType(entityTypeKey)
  if (!entityType) throw new ToolError(`no entity type "${entityTypeKey}" in the catalog`)

  if (entityTypeKey in writeRegistry) return executeCoreTool(ctx, operation, entityType, input)
  return executeGraphTool(ctx, operation, entityTypeKey, input)
}

async function executeCoreTool(
  ctx: ToolContext,
  operation: ToolOperation,
  entityType: EntityTypeRecord & { fields: FieldRecord[] },
  input: Record<string, unknown>,
): Promise<unknown> {
  const entityTypeKey = entityType.key
  switch (operation) {
    case 'create': {
      const writer = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
      const { rest, lowConfidence, confidenceNote } = extractConfidenceSignal(input)
      const patch = coerceFieldTypes(entityType.fields, rest)
      return writer.propose({ entityTypeKey, operation: 'create', patch, proposedBy: 'ai', lowConfidence, confidenceNote })
    }
    case 'update': {
      const { id, ...rest } = input
      if (typeof id !== 'string') throw new ToolError('"update" requires an "id"')
      const writer = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
      const signal = extractConfidenceSignal(rest)
      const patch = coerceFieldTypes(entityType.fields, signal.rest)
      return writer.propose({
        entityTypeKey,
        operation: 'update',
        rowId: id,
        patch,
        proposedBy: 'ai',
        lowConfidence: signal.lowConfidence,
        confidenceNote: signal.confidenceNote,
      })
    }
    case 'read': {
      const id = input.id
      if (typeof id !== 'string') throw new ToolError('"read" requires an "id"')
      const table = resolveTable(entityTypeKey)
      const [row] = await (ctx.db as any)
        .select()
        .from(table)
        .where(and(eq(tenantIdColumn(table), ctx.tenantId), eq(idColumn(table), id)))
        .limit(1)
      return row ?? null
    }
    case 'search': {
      const table = resolveTable(entityTypeKey)
      const values = toColumnValues(table, coerceFieldTypes(entityType.fields, input))
      const conditions = [eq(tenantIdColumn(table), ctx.tenantId)]
      for (const [jsName, value] of Object.entries(values)) {
        conditions.push(eq((table as any)[jsName], value))
      }
      return (ctx.db as any)
        .select()
        .from(table)
        .where(and(...conditions))
        .limit(100)
    }
  }
}

async function executeGraphTool(
  ctx: ToolContext,
  operation: ToolOperation,
  entityTypeKey: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const graph = new GraphLayer(ctx.pool, ctx.tenantId)

  switch (operation) {
    case 'create': {
      const nodeId = randomUUID()
      await graph.createNode(entityTypeKey, nodeId, input)
      return { nodeId, label: entityTypeKey, properties: input } satisfies GraphNode
    }
    case 'read': {
      const id = input.id
      if (typeof id !== 'string') throw new ToolError('"read" requires an "id"')
      return graph.getNode(id)
    }
    case 'update': {
      const { id, ...patch } = input
      if (typeof id !== 'string') throw new ToolError('"update" requires an "id"')
      await graph.updateNode(id, patch)
      return graph.getNode(id)
    }
    case 'search': {
      return graph.findNodesByLabel(entityTypeKey, input)
    }
  }
}
