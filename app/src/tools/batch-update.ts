import { and, eq, getTableColumns, isNull } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { Catalog, type EntityTypeRecord, type FieldRecord } from '../catalog/service.js'
import { type EntityNames, isUuid, loadEntityNames, NAME_FIELD_KEYS } from '../entities/names.js'
import { idColumn, resolveTable, tenantIdColumn } from '../writer/registry.js'
import { Writer } from '../writer/service.js'
import { batchRow, parseInput, resolveSource, SOURCE_PROPERTIES, sourceInput } from './batch.js'
import { coerceFieldTypes, extractSignals, proposeRow, type ToolContext, ToolError, toToolError } from './execute.js'
import type { ToolDefinition } from './generate.js'
import { loadEntityTypes, requireRawFiles, saveImportRuns } from './records.js'
import { pickByNameOrId, resolveRefNames } from './reference.js'
import { validatePatchAgainstCatalog } from './validate.js'

// Item 3.40: changing many rows in one call. Each goes through the same
// function as a single update_<entity_type>, so nothing about risk tiers,
// provenance or undo is decided here — only which row is meant.

type EntityType = EntityTypeRecord & { fields: FieldRecord[] }

const batchUpdateInput = sourceInput.extend({ entity_type_key: z.string(), rows: z.array(batchRow).min(1) })

export const BATCH_UPDATE_TOOL_DEFINITION: ToolDefinition = {
  name: 'batch_update',
  entityTypeKey: '*',
  operation: 'update',
  description:
    'Change many existing rows of one entity type in a single call, each on its own: a bad row is reported and the others still go through. Each row has "id" plus only the fields to change, as update_<entity_type> takes them. "id" is the row\'s id, its exact name in either language, or, for rows without a name, the fields that single it out: a quote is {"ingredient_id": "beef brisket", "supplier_id": "Ding Ho"}, plus "price_per_unit" when that supplier has several. More than one match is an error listing them. A row may also set __source_location__, __low_confidence__/__confidence_note__, __entered_by__ and __idempotency_key__. Example: rows: [{"id": "salt", "category_id": "dry goods"}, {"id": "soy sauce", "category_id": "sauces"}]',
  inputSchema: {
    type: 'object',
    properties: {
      entity_type_key: { type: 'string', description: 'Which entity type every row in this batch is (e.g. "ingredient")' },
      ...SOURCE_PROPERTIES,
      rows: { type: 'array', description: 'One { "id", ...fields to change } per row', items: { type: 'object' } },
    },
    required: ['entity_type_key', 'rows'],
  },
}

export interface UpdateResult {
  index: number
  status: 'approved' | 'pending' | 'error'
  rowId?: string
  changeId?: string
  riskReasons?: string[]
  error?: string
}

type NamesOf = (entityTypeKey: string) => Promise<Map<string, EntityNames>>
const MAX_LISTED = 10

// The one row with these values, or an error showing how the candidates
// differ. Never a guess.
async function findByFields(ctx: ToolContext, entityType: EntityType, given: Record<string, unknown>, namesOf: NamesOf): Promise<string> {
  if (Object.keys(given).length === 0) throw new ToolError('"id" names no fields to find the row by')
  validatePatchAgainstCatalog(entityType, given)
  const unusable = entityType.fields.find((field) => field.key in given && (field.type === 'json' || field.type === 'binary'))
  if (unusable) throw new ToolError(`a row cannot be found by "${unusable.key}"`)
  const values = coerceFieldTypes(entityType.fields, await resolveRefNames(ctx, entityType, given, namesOf))

  const table = resolveTable(entityType.key)
  const columns = new Map(Object.values(getTableColumns(table)).map((column) => [column.name, column as AnyPgColumn]))
  const shown = entityType.fields.filter((field) => columns.has(field.key) && field.type !== 'binary' && field.type !== 'json' && field.key !== 'provenance_id')
  const rows: Record<string, unknown>[] = await (ctx.db as any)
    .select({ id: idColumn(table), ...Object.fromEntries(shown.map((field) => [field.key, columns.get(field.key)!])) })
    .from(table)
    .where(
      and(
        eq(tenantIdColumn(table), ctx.tenantId),
        ...Object.entries(values).map(([key, value]) => (value === null ? isNull(columns.get(key)!) : eq(columns.get(key)!, value))),
      ),
    )
  if (rows.length === 1) return rows[0]!.id as string
  const wanted = Object.entries(given).map(([key, value]) => `${key} "${String(value)}"`).join(', ')
  if (rows.length === 0) throw new ToolError(`no ${entityType.key} with ${wanted}`)

  const text = (value: unknown) => (value instanceof Date ? value.toISOString() : value === null ? 'empty' : String(value))
  const differing = shown.filter((field) => new Set(rows.map((row) => text(row[field.key]))).size > 1)
  const listed = await Promise.all(
    rows.slice(0, MAX_LISTED).map(async (row) => {
      const parts = await Promise.all(
        differing.map(async (field) => {
          const name = field.type === 'ref' && field.refEntityTypeKey ? (await namesOf(field.refEntityTypeKey)).get(row[field.key] as string)?.label : undefined
          return `${field.key}: ${name ?? text(row[field.key])}`
        }),
      )
      return `${row.id}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`
    }),
  )
  const more = rows.length > MAX_LISTED ? `; and ${rows.length - MAX_LISTED} more` : ''
  throw new ToolError(`${rows.length} ${entityType.key} rows have ${wanted} — add a field that tells them apart, or use the id: ${listed.join('; ')}${more}`)
}

async function findRow(ctx: ToolContext, entityType: EntityType, reference: unknown, namesOf: NamesOf): Promise<string> {
  if (reference && typeof reference === 'object' && !Array.isArray(reference)) return findByFields(ctx, entityType, reference as Record<string, unknown>, namesOf)
  if (typeof reference !== 'string' || reference === '') throw new ToolError('every row needs "id": the id, the exact name, or the fields that single the row out')
  if (isUuid(reference)) return reference
  if (!entityType.fields.some((field) => NAME_FIELD_KEYS.has(field.key))) {
    const refs = entityType.fields.filter((field) => field.type === 'ref' && field.key !== 'provenance_id').map((field) => field.key)
    throw new ToolError(`"${entityType.key}" rows have no name; give "id" as the fields that single the row out${refs.length > 0 ? `, e.g. ${refs.join(', ')}` : ''}`)
  }
  return pickByNameOrId(await namesOf(entityType.key), entityType.key, reference).id
}

export async function executeBatchUpdate(ctx: ToolContext, input: Record<string, unknown>) {
  const parsed = parseInput(batchUpdateInput, input)
  const entityType = (await loadEntityTypes(ctx, [parsed.entity_type_key])).get(parsed.entity_type_key)!
  const defaultRawFileId = await resolveSource(ctx, parsed)
  const sourceOf = (row: Record<string, unknown>) => (typeof row.__raw_file_id__ === 'string' ? row.__raw_file_id__ : defaultRawFileId)
  await requireRawFiles(ctx, [...new Set(parsed.rows.map(sourceOf).filter((id): id is string => Boolean(id)))])

  const loaded = new Map<string, Promise<Map<string, EntityNames>>>()
  const namesOf: NamesOf = (key) => {
    if (!loaded.has(key)) loaded.set(key, loadEntityNames(ctx.db, ctx.tenantId, key))
    return loaded.get(key)!
  }

  // Every row is found before any is changed, so renaming one cannot
  // change which row a later name means.
  const results: Array<UpdateResult | undefined> = parsed.rows.map(() => undefined)
  const planned: Array<{ rowId: string; patch: Record<string, unknown> } | undefined> = []
  const firstUse = new Map<string, number>()
  const fail = (index: number, error: unknown, rowId?: string): UpdateResult => ({ index, status: 'error', ...(rowId ? { rowId } : {}), error: toToolError(error).message })
  for (const [index, { id: reference, ...rest }] of parsed.rows.entries()) {
    try {
      const { rest: fields } = extractSignals(rest)
      if (Object.keys(fields).length === 0) throw new ToolError('nothing to change: give at least one field besides "id"')
      validatePatchAgainstCatalog(entityType, fields)
      const rowId = await findRow(ctx, entityType, reference, namesOf)
      const earlier = firstUse.get(rowId)
      if (earlier !== undefined) throw new ToolError(`row ${earlier + 1} of this call already changes the same ${entityType.key}; put all its changes in one row`)
      const resolved = await resolveRefNames(ctx, entityType, fields, namesOf)
      firstUse.set(rowId, index)
      const source = sourceOf(rest)
      planned[index] = { rowId, patch: { ...rest, ...resolved, ...(source ? { __raw_file_id__: source } : {}) } }
    } catch (error) {
      results[index] = fail(index, error)
    }
  }

  const lookup = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
  for (const [index, plan] of planned.entries()) {
    if (!plan) continue
    try {
      const key = plan.patch.__idempotency_key__
      const sent = typeof key === 'string' ? await lookup.findByIdempotencyKey(entityType.key, key) : undefined
      // Its own transaction, so a row that fails leaves no provenance row.
      const change =
        sent ??
        (await ctx.db.transaction(async (tx) => {
          const database = tx as ToolContext['db']
          return proposeRow({ ...ctx, db: database, catalog: new Catalog(database, ctx.tenantId) }, entityType, plan.patch, plan.rowId)
        }))
      if (change.status !== 'approved' && change.status !== 'pending') throw new ToolError(`this row was already sent and then ${change.status}`)
      results[index] = {
        index,
        status: change.status,
        rowId: change.rowId,
        changeId: change.id,
        ...(change.riskReasons ? { riskReasons: change.riskReasons as string[] } : {}),
      }
    } catch (error) {
      results[index] = fail(index, error, plan.rowId)
    }
  }

  const rows = results as UpdateResult[]
  await saveImportRuns(
    ctx,
    'update',
    rows.map((result, index) => ({ index, result, rawFileId: sourceOf(parsed.rows[index]!), entityTypeKey: entityType.key, rowData: parsed.rows[index]! })),
  )
  const count = (status: UpdateResult['status']) => rows.filter((row) => row.status === status).length
  return { changed: count('approved'), pending: count('pending'), failed: count('error'), rows }
}
