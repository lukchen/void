import { randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { Catalog, type EntityTypeRecord, type FieldRecord } from '../catalog/service.js'
import { importRunRows, importRuns } from '../db/import-schema.js'
import { rawFiles } from '../db/schema.js'
import { type EntityNames, groupBy, isUuid, labelOf, loadEntityNames, NAME_FIELD_KEYS } from '../entities/names.js'
import { notifyChange } from '../events/notify.js'
import { writeRegistry } from '../writer/registry.js'
import { Writer } from '../writer/service.js'
import { effectiveFromLocalDay } from './effective-date.js'
import { attachProvenance, coerceFieldTypes, extractSignals, type RowSignals, type ToolContext, ToolError, toToolError } from './execute.js'
import { pickByNameOrId } from './reference.js'
import { validatePatchAgainstCatalog } from './validate.js'

// Item 3.32: the one way many rows are created in a call — behind both
// batch_create (one entity type, each row on its own) and create_records
// (several types, all or nothing).

type EntityType = EntityTypeRecord & { fields: FieldRecord[] }

export interface RecordInput {
  entityTypeKey: string
  row: Record<string, unknown>
}

export interface RecordResult {
  index: number
  entityTypeKey: string
  key?: string
  // 'not_created': this row was fine, but another failed and the call is
  // all or nothing.
  status: 'approved' | 'pending' | 'error' | 'not_created'
  rowId?: string
  error?: string
}

interface Planned {
  entityType: EntityType
  signals: RowSignals
  // Catalog fields only, still in wire format.
  patch: Record<string, unknown>
  // ref field -> the row in this call it points at.
  dependencies: Map<string, number>
  rowId: string
  // What an earlier, timed-out attempt with the same key already created.
  existingRowId?: string
  result?: RecordResult
}

class Rollback extends Error {}

const describeRow = (index: number, planned: Planned) => `row ${index + 1}${planned.signals.key ? ` ("${planned.signals.key}")` : ''}`

export async function loadEntityTypes(ctx: ToolContext, keys: string[]): Promise<Map<string, EntityType>> {
  const types = new Map<string, EntityType>()
  for (const key of new Set(keys)) {
    if (!(key in writeRegistry)) throw new ToolError(`only core-table entity types can be sent this way; "${key}" is not one`)
    const entityType = await ctx.catalog.getEntityType(key)
    if (!entityType) throw new ToolError(`no entity type "${key}" in the catalog`)
    types.set(key, entityType)
  }
  return types
}

// Turns names and temporary keys in ref fields into ids or into links
// between rows of this call.
async function planReferences(ctx: ToolContext, plan: Planned[]): Promise<void> {
  const byKey = new Map<string, number>()
  plan.forEach((planned, index) => {
    const key = planned.signals.key
    if (key === undefined) return
    if (byKey.has(key)) throw new ToolError(`"__key__" "${key}" is used by more than one row`)
    byKey.set(key, index)
  })

  const namesByType = new Map<string, Promise<Map<string, EntityNames>>>()
  const namesOf = (entityTypeKey: string) => {
    let names = namesByType.get(entityTypeKey)
    if (!names) {
      names = loadEntityNames(ctx.db, ctx.tenantId, entityTypeKey).then((existing) => {
        plan.forEach((planned, index) => {
          if (planned.entityType.key !== entityTypeKey) return
          if (planned.existingRowId) existing.delete(planned.existingRowId)
          const own = Object.fromEntries(
            Object.entries(planned.patch).filter((e): e is [string, string] => NAME_FIELD_KEYS.has(e[0]) && typeof e[1] === 'string' && e[1] !== ''),
          )
          existing.set(planned.rowId, { id: planned.rowId, names: own, label: labelOf(own), hint: `new, ${describeRow(index, planned)}` })
        })
        return existing
      })
      namesByType.set(entityTypeKey, names)
    }
    return names
  }

  const indexByRowId = new Map(plan.map((planned, index) => [planned.rowId, index]))
  for (const [index, planned] of plan.entries()) {
    if (planned.result) continue
    try {
      for (const field of planned.entityType.fields) {
        const value = planned.patch[field.key]
        if (field.type !== 'ref' || !field.refEntityTypeKey || typeof value !== 'string' || isUuid(value)) continue
        let target = value.startsWith('@') ? byKey.get(value.slice(1)) : undefined
        if (target === undefined && !(field.refEntityTypeKey in writeRegistry)) continue
        if (target === undefined) {
          const match = pickByNameOrId(await namesOf(field.refEntityTypeKey), field.refEntityTypeKey, value)
          target = indexByRowId.get(match.id)
          if (target === undefined) planned.patch[field.key] = match.id
        }
        if (target === undefined) continue
        const targetType = plan[target]!.entityType.key
        if (targetType !== field.refEntityTypeKey) {
          throw new ToolError(`"${field.key}" must point at a "${field.refEntityTypeKey}", but "${value}" is a "${targetType}"`)
        }
        planned.dependencies.set(field.key, target)
      }
    } catch (error) {
      planned.result = failure(index, planned, toToolError(error).message)
    }
  }
}

const failure = (index: number, planned: Planned, error: string): RecordResult => ({
  index,
  entityTypeKey: planned.entityType.key,
  ...(planned.signals.key ? { key: planned.signals.key } : {}),
  status: 'error',
  error,
})

// Referenced rows first; otherwise the caller's order. A row in a circle
// can never be inserted, so it is reported.
function creationOrder(plan: Planned[]): number[] {
  const order: number[] = []
  const state = new Map<number, 'visiting' | 'done'>()
  const visit = (index: number) => {
    const planned = plan[index]!
    if (state.get(index) === 'done') return
    if (state.get(index) === 'visiting') {
      planned.result ??= failure(index, planned, 'this row refers to itself through other rows in this call')
      return
    }
    state.set(index, 'visiting')
    for (const dependency of planned.dependencies.values()) visit(dependency)
    state.set(index, 'done')
    order.push(index)
  }
  plan.forEach((_, index) => visit(index))
  return order
}

export async function createRecords(
  ctx: ToolContext,
  records: RecordInput[],
  options: { rawFileId?: string; allOrNothing: boolean },
): Promise<RecordResult[]> {
  const types = await loadEntityTypes(ctx, records.map((record) => record.entityTypeKey))
  const plan: Planned[] = records.map(({ entityTypeKey, row }, index) => {
    const { rest, signals } = extractSignals(row)
    const planned: Planned = { entityType: types.get(entityTypeKey)!, signals, patch: rest, dependencies: new Map(), rowId: randomUUID() }
    try {
      // Item 3.22: one bad row fails with a message naming the fix.
      validatePatchAgainstCatalog(planned.entityType, rest)
    } catch (error) {
      planned.result = failure(index, planned, toToolError(error).message)
    }
    return planned
  })

  const rawFileIds = [...new Set([options.rawFileId, ...plan.map((p) => p.signals.rawFileId)].filter((id): id is string => Boolean(id)))]
  await requireRawFiles(ctx, rawFileIds)

  const lookup = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
  for (const planned of plan) {
    if (!planned.signals.idempotencyKey) continue
    planned.existingRowId = (await lookup.findByIdempotencyKey(planned.entityType.key, planned.signals.idempotencyKey))?.rowId
  }
  await planReferences(ctx, plan)
  const order = creationOrder(plan)

  const createAll = async (database: ToolContext['db']) => {
    for (const index of order) {
      const planned = plan[index]!
      if (planned.result) continue
      try {
        const needed = [...planned.dependencies].map(([field, target]) => ({ field, target, result: plan[target]!.result }))
        const missing = needed.find((entry) => entry.result?.status === 'error')
        if (missing) throw new ToolError(`"${missing.field}" points at ${describeRow(missing.target, plan[missing.target]!)}, which failed`)
        for (const { field, result } of needed) planned.patch[field] = result!.rowId

        // Its own transaction (a savepoint when all-or-nothing), so a row
        // that fails leaves no provenance row behind either.
        const record = await database.transaction(async (tx) => {
          const tenantDb = tx as ToolContext['db']
          const writer = new Writer(tenantDb, ctx.tenantId, new Catalog(tenantDb, ctx.tenantId))
          const rawFileId = planned.signals.rawFileId ?? options.rawFileId
          const patch = await attachProvenance(writer, planned.entityType, coerceFieldTypes(planned.entityType.fields, await effectiveFromLocalDay(ctx, planned.patch)), {
            rawFileId,
            locator: planned.signals.sourceLocation,
            enteredBy: planned.signals.enteredBy,
          })
          return writer.propose({
            entityTypeKey: planned.entityType.key,
            operation: 'create',
            rowId: planned.rowId,
            patch,
            proposedBy: rawFileId ? (ctx.actorId ?? 'ai') : (planned.signals.enteredBy ?? ctx.actorId ?? 'ai'),
            lowConfidence: planned.signals.lowConfidence,
            confidenceNote: planned.signals.confidenceNote,
            idempotencyKey: planned.signals.idempotencyKey,
            dependsOnPending: needed.some((entry) => entry.result?.status === 'pending'),
          })
        })
        if (record.status !== 'approved' && record.status !== 'pending') throw new ToolError(`this row was already sent and then ${record.status}`)
        planned.result = {
          index,
          entityTypeKey: planned.entityType.key,
          ...(planned.signals.key ? { key: planned.signals.key } : {}),
          status: record.status,
          rowId: record.rowId,
        }
      } catch (error) {
        planned.result = failure(index, planned, toToolError(error).message)
      }
    }
  }

  if (!options.allOrNothing) {
    await createAll(ctx.db)
  } else {
    try {
      await ctx.db.transaction(async (tx) => {
        await createAll(tx as ToolContext['db'])
        if (plan.some((planned) => planned.result!.status === 'error')) throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
      // Nothing was written, so there is no import to record either — the
      // caller has every row's error and sends the call again.
      return plan.map(({ result }) => {
        if (result!.status === 'error') return result!
        const { rowId: _, ...rest } = result!
        return { ...rest, status: 'not_created' as const }
      })
    }
  }

  await saveImportRuns(
    ctx,
    'create',
    plan.map((planned, index) => ({
      index,
      result: planned.result!,
      rawFileId: planned.signals.rawFileId ?? options.rawFileId,
      entityTypeKey: planned.entityType.key,
      // As submitted, except that a temporary key means nothing outside
      // this call: where its row was created, keep the id, so a failed
      // row can be retried on its own.
      rowData: {
        ...records[index]!.row,
        ...Object.fromEntries(
          [...planned.dependencies].flatMap(([field, target]) => (plan[target]!.result?.rowId ? [[field, plan[target]!.result!.rowId]] : [])),
        ),
      },
    })),
  )
  return plan.map((planned) => planned.result!)
}

export async function requireRawFiles(ctx: ToolContext, ids: string[]): Promise<void> {
  const badId = ids.find((id) => !isUuid(id))
  if (badId) throw new ToolError(`"${badId}" is not a raw_file id`)
  if (ids.length === 0) return
  const found = await ctx.db
    .select({ id: rawFiles.id })
    .from(rawFiles)
    .where(and(eq(rawFiles.tenantId, ctx.tenantId), inArray(rawFiles.id, ids)))
  const missing = ids.find((id) => !found.some((row) => row.id === id))
  if (missing) throw new ToolError(`no raw_file "${missing}" for this business`)
}

interface ImportEntry {
  index: number
  rawFileId?: string
  entityTypeKey: string
  // `changeId` for an update: the row itself existed before.
  result: { status: string; rowId?: string; changeId?: string; error?: string }
  rowData: Record<string, unknown>
}

// Item 3.16: what was entered or changed (3.40) from each source, for the
// Import page. Rows with no source have nothing to attach this to.
export async function saveImportRuns(ctx: ToolContext, operation: 'create' | 'update', all: ImportEntry[]): Promise<void> {
  const entries = all.filter((entry): entry is ImportEntry & { rawFileId: string } => Boolean(entry.rawFileId))
  const runs = groupBy(entries, (entry) => `${entry.rawFileId} ${entry.entityTypeKey}`)
  for (const run of runs.values()) {
    const { rawFileId, entityTypeKey } = run[0]!
    const [inserted] = await ctx.db
      .insert(importRuns)
      .values({ tenantId: ctx.tenantId, rawFileId, entityTypeKey, operation, proposedBy: ctx.actorId ?? 'ai' })
      .returning()
    await ctx.db.insert(importRunRows).values(
      run.map(({ index, result, rowData }) => ({
        tenantId: ctx.tenantId,
        importRunId: inserted!.id,
        rowIndex: index,
        status: result.status,
        rowId: result.rowId ?? null,
        changeRecordId: result.changeId ?? null,
        rowData,
        error: result.error ?? null,
      })),
    )
  }
  // Item 3.12-style live update: once per call, not per row.
  if (runs.size > 0) await notifyChange(ctx.db, { tenantId: ctx.tenantId, entityTypeKey: 'raw_file', operation: 'update' })
}
