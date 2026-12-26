import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import type { Catalog, EntityTypeRecord, FieldRecord } from '../catalog/service.js'
import { listEntityRows } from '../entities/service.js'
import { GraphLayer, type GraphNode } from '../graph/service.js'
import { idColumn, resolveTable, tenantIdColumn, writeRegistry } from '../writer/registry.js'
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
  // Item 3.17: who/what is actually calling — a token's id, or a logged-
  // in user's identifier — so `change_records.proposed_by` says who to
  // credit (or blame) instead of a blanket 'ai' for every caller. Falls
  // back to 'ai' when absent (e.g. the existing service-layer tests that
  // build a ToolContext directly, with no HTTP actor behind them).
  actorId?: string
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
    // Item 3.14: query-string filters arrive as strings even for a
    // `boolean` field (e.g. `?preferred=true`) — a real JSON `true`/`false`
    // body (the create/update tools' usual case) is never typeof 'string'
    // to begin with, so this is a no-op for them.
    if (field.type === 'boolean' && (value === 'true' || value === 'false')) coerced[field.key] = value === 'true'
  }
  return coerced
}

// Item 3.8: '__entered_by__' is a meta field (tools/generate.ts), same
// double-underscore convention as the confidence signal above.
export function extractProvenanceSignal(input: Record<string, unknown>): {
  rest: Record<string, unknown>
  enteredBy?: string
} {
  const { __entered_by__, ...rest } = input
  return { rest, enteredBy: typeof __entered_by__ === 'string' ? __entered_by__ : undefined }
}

// Item 3.17: '__idempotency_key__' is a meta field (tools/generate.ts),
// same double-underscore convention as the signals above.
export function extractIdempotencySignal(input: Record<string, unknown>): {
  rest: Record<string, unknown>
  idempotencyKey?: string
} {
  const { __idempotency_key__, ...rest } = input
  return { rest, idempotencyKey: typeof __idempotency_key__ === 'string' ? __idempotency_key__ : undefined }
}

// Shared by a single create/update call here and by batch_create
// (tools/batch.ts) — one row is attributed at most one way: a
// `provenance_id` already on the patch wins outright; otherwise a
// `raw_file_id` (item 3.1/3.2) beats `enteredBy` (item 3.8), since a row
// read off a raw file was never actually hand-typed even if a human also
// passed `__entered_by__` by mistake. Neither given, and this entity type
// has no `provenance_id` field, or none applies: the patch is returned
// unchanged — provenance stays null, which is fine (nullable for now).
export async function attachProvenance(
  writer: Writer,
  entityType: EntityTypeRecord & { fields: FieldRecord[] },
  patch: Record<string, unknown>,
  options: { rawFileId?: string; locator?: string; enteredBy?: string },
): Promise<Record<string, unknown>> {
  if ('provenance_id' in patch) return patch
  const hasProvenanceField = entityType.fields.some((f) => f.key === 'provenance_id' && f.type === 'ref')
  if (!hasProvenanceField) return patch

  if (options.rawFileId) {
    const record = await writer.propose({
      entityTypeKey: 'provenance',
      operation: 'create',
      patch: { source: 'raw_file', raw_file_id: options.rawFileId, locator: options.locator },
      proposedBy: 'ai',
    })
    return { ...patch, provenance_id: record.rowId }
  }
  if (options.enteredBy) {
    const record = await writer.propose({
      entityTypeKey: 'provenance',
      operation: 'create',
      patch: { source: 'manual', entered_by: options.enteredBy },
      proposedBy: options.enteredBy,
    })
    return { ...patch, provenance_id: record.rowId }
  }
  return patch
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
  if (toolName === 'list_changes') {
    const { executeListChanges } = await import('./changes.js')
    return executeListChanges(ctx, input)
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
      const { rest: afterConfidence, lowConfidence, confidenceNote } = extractConfidenceSignal(input)
      const { rest: afterProvenance, enteredBy } = extractProvenanceSignal(afterConfidence)
      const { rest, idempotencyKey } = extractIdempotencySignal(afterProvenance)
      const patch = await attachProvenance(writer, entityType, coerceFieldTypes(entityType.fields, rest), { enteredBy })
      return writer.propose({
        entityTypeKey,
        operation: 'create',
        patch,
        proposedBy: enteredBy ?? ctx.actorId ?? 'ai',
        lowConfidence,
        confidenceNote,
        idempotencyKey,
      })
    }
    case 'update': {
      const { id, ...rest0 } = input
      if (typeof id !== 'string') throw new ToolError('"update" requires an "id"')
      const writer = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
      const signal = extractConfidenceSignal(rest0)
      const { rest: afterProvenance, enteredBy } = extractProvenanceSignal(signal.rest)
      const { rest, idempotencyKey } = extractIdempotencySignal(afterProvenance)
      const patch = await attachProvenance(writer, entityType, coerceFieldTypes(entityType.fields, rest), { enteredBy })
      return writer.propose({
        entityTypeKey,
        operation: 'update',
        rowId: id,
        patch,
        proposedBy: enteredBy ?? ctx.actorId ?? 'ai',
        lowConfidence: signal.lowConfidence,
        confidenceNote: signal.confidenceNote,
        idempotencyKey,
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
      // Exact-match filters, fixed 100-row cap, no partial match or
      // pagination — this tool's contract is unchanged (item 3.14 adds a
      // separate, human-facing list endpoint for that instead; see
      // entities/service.ts's own comment). `filters` here still keys by
      // catalog field key (resolveColumn resolves it the same way
      // toColumnValues used to), so coercion must happen first.
      const { rows } = await listEntityRows(ctx.db, ctx.tenantId, entityType, {
        filters: coerceFieldTypes(entityType.fields, input),
        limit: 100,
        offset: 0,
      })
      return rows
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
