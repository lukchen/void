import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { Catalog, EntityTypeRecord, FieldRecord } from '../catalog/service.js'
import { loadRefNames, NAME_FIELD_KEYS } from '../entities/names.js'
import { listEntityRows } from '../entities/service.js'
import { GraphLayer, type GraphNode } from '../graph/service.js'
import { normalizeName } from '../vector/text-match.js'
import { idColumn, resolveTable, tenantIdColumn, toPatch, writeRegistry } from '../writer/registry.js'
import { effectiveFromLocalDay } from './effective-date.js'
import { isSerializedBuffer, Writer } from '../writer/service.js'
import { MAX_SEARCH_LIMIT, type ToolOperation } from './generate.js'
import { validatePatchAgainstCatalog } from './validate.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

// Item 3.22: "Expected mistakes are tool errors, never internal errors,
// over both HTTP and MCP. No constraint name or JavaScript error text
// reaches the caller." A handful of named DB constraints get an actual
// translation (looked up by name, since the same violation always means
// the same thing to a caller); anything else Postgres rejects for a
// reason this doesn't yet name still gets a safe, generic message by its
// SQLSTATE code rather than its driver-generated text.
const CONSTRAINT_MESSAGES: Record<string, string> = {
  orders_store_channel_platform_order_id_unique: 'This order was already imported for this store and channel.',
  recipe_lines_exactly_one_reference: 'A recipe line needs either an ingredient or a sub-recipe — never both, never neither.',
  recipe_lines_no_direct_self_reference: 'A recipe line cannot use its own recipe as its sub-recipe.',
  channel_fees_place_and_time: 'This channel already has a fee starting at that moment.',
  channel_fees_percent_range: 'commission_percent must be between 0 and 100 (30 for 30%).',
  channel_fees_flat_not_negative: 'A flat fee cannot be negative.',
  recipe_lines_quantity_or_note: 'A recipe line without a quantity needs a quantity_note with the recipe\'s own words, e.g. "to taste".',
  recipe_lines_quantity_has_unit: 'A recipe line with a quantity needs its unit.',
  catalog_unit_conversions_factor_positive: 'A unit conversion factor must be greater than zero.',
  catalog_unit_conversions_distinct_units: 'A unit conversion needs two different units — "from" and "to" cannot be the same.',
  catalog_yield_ratios_ratio_valid: 'A yield ratio must be greater than zero and at most 1 (no more than 100% usable).',
  quotes_pack_quantity_positive: 'A pack quantity must be greater than zero.',
  quotes_pack_price_has_quantity: 'A pack price needs its pack_quantity: how many units are in the pack.',
  option_groups_choices_range: 'min_choices cannot be negative, and max_choices must be at least 1 and no less than min_choices.',
  option_groups_choices_whole: 'min_choices and max_choices must be whole numbers.',
  option_changes_one_removed: 'An option change takes out one thing: an ingredient or a sub-recipe. Add another option_change for more.',
  option_changes_one_added: 'An option change puts in one thing: an ingredient, a recipe or a dish. Add another option_change for more.',
  option_changes_something: 'An option change must take something out or put something in. An option that changes no ingredient needs no option_change.',
  option_changes_quantity: 'An amount must be greater than zero, say what is put in, and have a unit (a dish needs none).',
  option_prices_not_negative: 'An option price is what is charged on top; it cannot be negative.',
  dish_option_groups_once: 'This dish already has that option group.',
  dish_components_quantity_positive: 'A combo item needs a quantity greater than zero.',
  dish_components_not_itself: 'A combo cannot contain itself.',
  order_line_options_option_or_text: 'Give the option that was chosen, or the original words in raw_text.',
  order_line_options_quantity_positive: 'The quantity must be greater than zero.',
  dishes_recipe_or_ingredient: 'A dish is either made from a recipe or an ingredient sold as is — not both.',
  dishes_recipe_quantity_positive: 'The amount of recipe one sale uses must be greater than zero.',
  raw_files_content_or_url: 'A raw file needs its content, or the url of the document it links to.',
  raw_files_url_http: 'A link must start with http:// or https://.',
  users_email_unique: 'An account with this email already exists.',
  memberships_tenant_user_unique: 'This user is already a member of this business.',
}

export function isPostgresError(error: unknown): error is { code: string; constraint?: string; column?: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    /^[0-9A-Z]{5}$/.test((error as { code: string }).code)
  )
}

function translatePostgresError(error: { code: string; constraint?: string; column?: string }): string {
  const known = error.constraint ? CONSTRAINT_MESSAGES[error.constraint] : undefined
  if (known) return known
  switch (error.code) {
    case '23505': // unique_violation
      return 'This conflicts with an existing record (a uniqueness rule was violated).'
    case '23503': // foreign_key_violation
      return 'This refers to a record that does not exist.'
    case '23514': // check_violation
      return 'This value does not meet a rule for this field.'
    case '23502': // not_null_violation
      return error.column ? `"${error.column}" is required.` : 'A required field is missing.'
    default:
      return 'Something went wrong completing this request. Check the input and try again.'
  }
}

// A handful of builtin JS error types that mean "this is a raw, unvetted
// error" (a bug, a library crash, a driver error) rather than one of this
// codebase's own named error classes (WriterError, CostAggregationError,
// etc.) — every one of those already sets a distinct `.name` in its own
// constructor and writes a message meant to be read by the caller, so it
// passes through unchanged; anything with one of these generic names, or
// a raw Postgres error, does not.
const OPAQUE_ERROR_NAMES = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError'])

export function toToolError(error: unknown): ToolError {
  if (error instanceof ToolError) return error
  if (isPostgresError(error)) {
    console.error('[tool error] postgres', error)
    return new ToolError(translatePostgresError(error))
  }
  if (error instanceof Error && !OPAQUE_ERROR_NAMES.has(error.name)) return new ToolError(error.message)
  console.error('[tool error] unexpected', error)
  return new ToolError('Something went wrong completing this request. Check the input and try again.')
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
// What a create/update call says about the write itself rather than the
// row: confidence (item 3.4), who typed it (3.8), a retry key (3.17), and
// its source, exact place in it and temporary key (3.32). Double-
// underscore fields (tools/generate.ts), never catalog fields — pulled out
// before the patch is built.
const signalsInput = z.object({
  __low_confidence__: z.boolean().optional(),
  __confidence_note__: z.string().optional(),
  __entered_by__: z.string().optional(),
  __idempotency_key__: z.string().min(1).optional(),
  __raw_file_id__: z.string().min(1).optional(),
  __source_location__: z.string().min(1).optional(),
  __key__: z.string().min(1).optional(),
})

export interface RowSignals {
  lowConfidence?: boolean
  confidenceNote?: string
  enteredBy?: string
  idempotencyKey?: string
  rawFileId?: string
  sourceLocation?: string
  key?: string
}

export function extractSignals(input: Record<string, unknown>): { rest: Record<string, unknown>; signals: RowSignals } {
  const signalKeys = new Set(Object.keys(signalsInput.shape))
  const entries = Object.entries(input)
  const parsed = signalsInput.safeParse(Object.fromEntries(entries.filter(([key, value]) => signalKeys.has(key) && value !== null)))
  if (!parsed.success) {
    throw new ToolError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '))
  }
  const given = parsed.data
  return {
    rest: Object.fromEntries(entries.filter(([key]) => !signalKeys.has(key))),
    signals: {
      lowConfidence: given.__low_confidence__,
      confidenceNote: given.__confidence_note__,
      enteredBy: given.__entered_by__,
      idempotencyKey: given.__idempotency_key__,
      rawFileId: given.__raw_file_id__,
      sourceLocation: given.__source_location__,
      key: given.__key__,
    },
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

// The read side of coerceFieldTypes' `binary` case: item 3.16 needs an AI
// reading a raw_file back to get the same base64 string it would send to
// create_raw_file, not JSON.stringify's default `{type:'Buffer',data:[...]}`
// array-of-bytes dump (correct, but unusable). A real Buffer survives
// as-is only through a `bytea` column ('read'/'search' below, selected
// straight off the table); 'create'/'update' instead encode theirs from
// `change_records.patch`, a jsonb column with no binary type — inserting a
// Buffer there round-trips it through `Buffer.prototype.toJSON()`, and
// reading it back gives that same plain `{type:'Buffer',data:[...]}`
// object, never a reconstructed Buffer. Both shapes need handling here.
function encodeBinaryFields<T extends Record<string, unknown> | null | undefined>(fields: FieldRecord[], row: T): T {
  if (!row) return row
  const encoded = { ...row } as Record<string, unknown>
  for (const field of fields) {
    if (field.type !== 'binary') continue
    const value = encoded[field.key]
    if (Buffer.isBuffer(value)) encoded[field.key] = value.toString('base64')
    else if (isSerializedBuffer(value)) encoded[field.key] = Buffer.from(value.data).toString('base64')
  }
  return encoded as T
}

// Item 3.21: "search_raw_file and list results never include file
// content, only details" — a binary field (raw_file.content today, but
// this is a general rule for any entity type with one, not a raw_file
// special case) can be large enough that base64-encoding it into every
// row of a 100-row search result is its own problem, on top of
// `read_<entity>` already being the one tool meant to fetch it. Dropped
// post-fetch rather than excluded from the `select()` for now — simpler,
// and correct for what the backlog actually asks (the response never
// carries it), even though a column-level select would also save the
// DB round trip; that's a performance follow-on, not a correctness gap.
export function omitBinaryFields<T extends Record<string, unknown>>(fields: FieldRecord[], row: T): T {
  const omitted = { ...row } as Record<string, unknown>
  for (const field of fields) {
    if (field.type === 'binary') delete omitted[field.key]
  }
  return omitted as T
}

// Shared by a single create/update call here and by records.ts
// — one row is attributed at most one way: a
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
//
// Item 3.22: every caller (HTTP's POST /tools/:name, the MCP server) only
// has to check `instanceof ToolError` — this is the one place that
// guarantees that holds, translating anything else (a raw Postgres
// constraint violation, a stray TypeError) into one before it escapes,
// rather than each transport needing its own copy of that translation.
export async function executeTool(ctx: ToolContext, toolName: string, input: Record<string, unknown>): Promise<unknown> {
  try {
    return await executeToolInner(ctx, toolName, input)
  } catch (error) {
    throw toToolError(error)
  }
}

async function executeToolInner(ctx: ToolContext, toolName: string, input: Record<string, unknown>): Promise<unknown> {
  // 'batch_create' (item 3.2) and 'resolve_entity'/'index_entity' (item
  // 3.3) are fixed tools, not generated per entity type, so none matches
  // parseToolName's <operation>_<entity_type_key> convention — dispatched
  // here by exact name instead. Dynamic imports avoid a static circular
  // dependency (both modules import from this one).
  if (toolName === 'get_connection') {
    const { executeGetConnection } = await import('./connection.js')
    return executeGetConnection(ctx)
  }
  if (toolName === 'get_dish_cost') {
    const { executeGetDishCost } = await import('./check-work.js')
    return executeGetDishCost(ctx, input)
  }
  if (toolName === 'get_dish_options') {
    const { executeGetDishOptions } = await import('./check-work.js')
    return executeGetDishOptions(ctx, input)
  }
  if (toolName === 'get_dish_allergens') {
    const { executeGetDishAllergens } = await import('./check-work.js')
    return executeGetDishAllergens(ctx, input)
  }
  if (toolName === 'get_needed_attention') {
    const { executeGetNeededAttention } = await import('./check-work.js')
    return executeGetNeededAttention(ctx)
  }
  if (toolName === 'batch_create') {
    const { executeBatchCreate } = await import('./batch.js')
    return executeBatchCreate(ctx, input)
  }
  if (toolName === 'create_records') {
    const { executeCreateRecords } = await import('./batch.js')
    return executeCreateRecords(ctx, input)
  }
  if (toolName === 'batch_update') {
    const { executeBatchUpdate } = await import('./batch-update.js')
    return executeBatchUpdate(ctx, input)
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
  if (toolName === 'withdraw_changes') {
    const { executeWithdrawChanges } = await import('./changes.js')
    return executeWithdrawChanges(ctx, input)
  }
  if (toolName === 'list_files_to_import') {
    const { executeListFilesToImport } = await import('./imports.js')
    return executeListFilesToImport(ctx)
  }

  const { operation, entityTypeKey } = parseToolName(toolName)

  const entityType = await ctx.catalog.getEntityType(entityTypeKey)
  if (!entityType) throw new ToolError(`no entity type "${entityTypeKey}" in the catalog`)

  if (entityTypeKey in writeRegistry) return executeCoreTool(ctx, operation, entityType, input)
  return executeGraphTool(ctx, operation, entityTypeKey, input)
}

// One create, or one update when `rowId` is given. Item 3.32: refs may be
// names, and the answer is ids and status — `__full_result__` asks for the
// whole stored record back.
export async function proposeRow(
  ctx: ToolContext,
  entityType: EntityTypeRecord & { fields: FieldRecord[] },
  input: Record<string, unknown>,
  rowId?: string,
): Promise<{ id: string; rowId: string; status: string; riskReasons?: unknown; patch?: unknown }> {
  const { __full_result__: fullResult, ...rest0 } = input
  const { rest, signals } = extractSignals(rest0)
  if (signals.key) throw new ToolError('"__key__" only means something among the rows of one create_records or batch_create call')
  validatePatchAgainstCatalog(entityType, rest)
  const { resolveRefNames } = await import('./reference.js')
  const resolved = await resolveRefNames(ctx, entityType, rest)
  const writer = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
  const patch = await attachProvenance(writer, entityType, coerceFieldTypes(entityType.fields, await effectiveFromLocalDay(ctx, resolved)), {
    rawFileId: signals.rawFileId,
    locator: signals.sourceLocation,
    enteredBy: signals.enteredBy,
  })
  const record = await writer.propose({
    entityTypeKey: entityType.key,
    ...(rowId === undefined ? { operation: 'create' as const } : { operation: 'update' as const, rowId }),
    patch,
    proposedBy: signals.enteredBy ?? ctx.actorId ?? 'ai',
    lowConfidence: signals.lowConfidence,
    confidenceNote: signals.confidenceNote,
    idempotencyKey: signals.idempotencyKey,
  })
  if (fullResult === true) return { ...record, patch: encodeBinaryFields(entityType.fields, record.patch as Record<string, unknown>) }
  return { id: record.id, rowId: record.rowId, status: record.status, ...(record.riskReasons ? { riskReasons: record.riskReasons } : {}) }
}

const pagingInput = z.object({
  __query__: z.string().min(1).optional(),
  __limit__: z.coerce.number().int().positive().max(MAX_SEARCH_LIMIT).default(100),
  __offset__: z.coerce.number().int().nonnegative().default(0),
})

// The search tools' meta fields (tools/generate.ts), same double-
// underscore convention as the signals above.
function extractPaging(input: Record<string, unknown>) {
  const { __query__, __limit__, __offset__, ...rest } = input
  const parsed = pagingInput.safeParse({ __query__, __limit__, __offset__ })
  if (!parsed.success) {
    throw new ToolError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '))
  }
  return { rest, query: parsed.data.__query__, limit: parsed.data.__limit__, offset: parsed.data.__offset__ }
}

// Adds `names` — what each id in the row refers to — next to the ids.
export async function withRefNames(
  ctx: Pick<ToolContext, 'db' | 'tenantId'>,
  entityType: EntityTypeRecord & { fields: FieldRecord[] },
  rows: Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const table = resolveTable(entityType.key)
  const keys = entityType.fields.filter((f) => f.type === 'ref').map((f) => f.key)
  if (keys.length === 0) return rows
  const names = await loadRefNames(ctx.db, ctx.tenantId, entityType.fields, rows.map((row) => toPatch(table, row, keys)))
  return rows.map((row, i) => (Object.keys(names[i]!).length > 0 ? { ...row, names: names[i] } : row))
}

async function executeCoreTool(
  ctx: ToolContext,
  operation: ToolOperation,
  entityType: EntityTypeRecord & { fields: FieldRecord[] },
  input: Record<string, unknown>,
): Promise<unknown> {
  const entityTypeKey = entityType.key
  switch (operation) {
    case 'create':
      return proposeRow(ctx, entityType, input)
    case 'update': {
      const { id, ...rest } = input
      if (typeof id !== 'string') throw new ToolError('"update" requires an "id"')
      return proposeRow(ctx, entityType, rest, id)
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
      if (!row) return null
      const [named] = await withRefNames(ctx, entityType, [row])
      return encodeBinaryFields(entityType.fields, named)
    }
    case 'search': {
      // Item 3.31: a result always says how many rows matched in all, so
      // a page is never mistaken for everything.
      const { rest, query, limit, offset } = extractPaging(input)
      if (query !== undefined && !entityType.fields.some((f) => NAME_FIELD_KEYS.has(f.key))) {
        throw new ToolError(`"${entityTypeKey}" rows have no name to search with __query__ — filter by a field instead`)
      }
      const { rows, total } = await listEntityRows(ctx.db, ctx.tenantId, entityType, {
        filters: coerceFieldTypes(entityType.fields, rest),
        query,
        limit,
        offset,
      })
      const named = await withRefNames(ctx, entityType, rows)
      return { total, limit, offset, rows: named.map((row) => omitBinaryFields(entityType.fields, row)) }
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
      const { rest, query, limit, offset } = extractPaging(input)
      const found = await graph.findNodesByLabel(entityTypeKey, rest)
      const wanted = query === undefined ? undefined : normalizeName(query)
      const matching = wanted
        ? found.filter((node) => [...NAME_FIELD_KEYS].some((key) => normalizeName(String(node.properties[key] ?? '')).includes(wanted)))
        : found
      return { total: matching.length, limit, offset, rows: matching.slice(offset, offset + limit) }
    }
  }
}
