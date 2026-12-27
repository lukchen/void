import { and, eq, getTableColumns, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { Catalog, EntityTypeRecord, FieldRecord } from '../catalog/service.js'
import { apiTokens, changeRecords, users } from '../db/schema.js'
import { idColumn, resolveTable, tenantIdColumn, writeRegistry } from '../writer/registry.js'
import { groupBy, isUuid, labelOf, NAME_FIELD_KEYS } from './names.js'

type Database = NodePgDatabase<Record<string, unknown>>
export type ChangeRecord = typeof changeRecords.$inferSelect
type EntityType = EntityTypeRecord & { fields: FieldRecord[] }

// What tells rows without a name apart, besides what they refer to.
const LABEL_FIELDS: Record<string, string[]> = {
  channel: ['key'],
  raw_file: ['original_name'],
  provenance: ['locator', 'entered_by'],
  entity_alias: ['alias_text'],
  unit_conversion: ['from_unit', 'to_unit'],
  order: ['platform_order_id'],
  order_line: ['raw_text'],
  order_line_option: ['raw_text'],
  expense: ['category'],
}
// An order line's order's channel; further out says nothing about the row.
const MAX_DEPTH = 3

class Describer {
  private readonly types = new Map<string, Promise<EntityType | null>>()
  constructor(
    private readonly db: Database,
    private readonly tenantId: string,
    private readonly catalog: Catalog,
  ) {}

  type(key: string): Promise<EntityType | null> {
    if (!this.types.has(key)) this.types.set(key, this.catalog.getEntityType(key))
    return this.types.get(key)!
  }

  // Every row by catalog field key. A row that is not in its table — still
  // pending, or its creation rejected or undone — is read off the change
  // that proposed it.
  private async load(entityType: EntityType, ids: string[], keys: string[]): Promise<Map<string, Record<string, unknown>>> {
    const table = resolveTable(entityType.key)
    const columns = Object.values(getTableColumns(table)).filter((column) => keys.includes(column.name)) as AnyPgColumn[]
    const rows: Record<string, unknown>[] = await (this.db as any)
      .select({ id: idColumn(table), ...Object.fromEntries(columns.map((column) => [column.name, column])) })
      .from(table)
      .where(and(eq(tenantIdColumn(table), this.tenantId), inArray(idColumn(table), ids)))
    const found = new Map(rows.map((row) => [row.id as string, row]))
    const absent = ids.filter((id) => !found.has(id))
    if (absent.length === 0) return found
    const proposed = await this.db
      .select({ rowId: changeRecords.rowId, patch: changeRecords.patch })
      .from(changeRecords)
      .where(
        and(
          eq(changeRecords.tenantId, this.tenantId),
          eq(changeRecords.entityTypeKey, entityType.key),
          eq(changeRecords.operation, 'create'),
          inArray(changeRecords.rowId, absent),
        ),
      )
    for (const { rowId, patch } of proposed) found.set(rowId, patch as Record<string, unknown>)
    return found
  }

  // id -> what to call the row: its name, else what it refers to ("牛油 ·
  // Ding Ho Foods" for a quote). Ids that lead nowhere are left out.
  async rows(entityTypeKey: string, ids: string[], depth = 0): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter(isUuid))]
    const entityType = wanted.length > 0 && entityTypeKey in writeRegistry ? await this.type(entityTypeKey) : null
    if (!entityType) return new Map()
    const extra = LABEL_FIELDS[entityTypeKey] ?? []
    const names = entityType.fields.filter((field) => NAME_FIELD_KEYS.has(field.key)).map((field) => field.key)
    // The catalog stores no field order, so the table's own keeps a label
    // the same every time.
    const order = Object.values(getTableColumns(resolveTable(entityTypeKey))).map((column) => column.name)
    const refs = entityType.fields
      .filter((field) => field.type === 'ref' && field.refEntityTypeKey && field.refEntityTypeKey !== 'provenance')
      .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
    const rows = await this.load(entityType, wanted, [...names, ...extra, ...refs.map((field) => field.key)])

    const labels = new Map<string, string>()
    const nameless: Array<[string, Record<string, unknown>]> = []
    for (const [id, row] of rows) {
      const name = labelOf(Object.fromEntries(names.map((key) => [key, String(row[key] ?? '')])))
      if (name) labels.set(id, name)
      else nameless.push([id, row])
    }
    if (nameless.length === 0) return labels
    const referred = new Map<string, string>()
    if (depth < MAX_DEPTH) {
      for (const [refType, fields] of groupBy(refs, (field) => field.refEntityTypeKey!)) {
        const inner = await this.rows(refType, nameless.flatMap(([, row]) => fields.map((field) => row[field.key]).filter(isUuid)), depth + 1)
        for (const [id, label] of inner) referred.set(id, label)
      }
    }
    for (const [id, row] of nameless) {
      const parts = [...refs.map((field) => referred.get(row[field.key] as string)), ...extra.map((key) => row[key])]
      const label = parts.filter(Boolean).map(String).join(' · ')
      if (label) labels.set(id, label)
    }
    return labels
  }
}

// `dishId`, `dish_id` -> "dish": how a block's params name what they are
// about (features/calculation.ts).
const typeOfKey = (key: string) => key.replace(/([a-z])Id$/, '$1_id').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/_id$/, '')

function idsInside(value: unknown, add: (entityTypeKey: string, id: string) => void, key = ''): void {
  if (isUuid(value)) add(typeOfKey(key), value)
  else if (Array.isArray(value)) value.forEach((item) => idsInside(item, add, key.replace(/s$/, '')))
  else if (value && typeof value === 'object') for (const [innerKey, inner] of Object.entries(value)) idsInside(inner, add, innerKey)
}

// Names people and AI connections as recorded on a change: a bare user
// id, "user:<id>" or "token:<id>". Without a name, left out.
async function actorNames(db: Database, tenantId: string, actors: string[]): Promise<Map<string, string>> {
  const idOf = (actor: string) => actor.replace(/^(user|token):/, '')
  const ids = [...new Set(actors.map(idOf).filter(isUuid))]
  if (ids.length === 0) return new Map()
  const [people, tokens] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)),
    db.select({ id: apiTokens.id, name: apiTokens.name }).from(apiTokens).where(and(eq(apiTokens.tenantId, tenantId), inArray(apiTokens.id, ids))),
  ])
  const names = new Map([...people, ...tokens].map((row) => [row.id, row.name]))
  return new Map(actors.flatMap((actor) => (names.get(idOf(actor)) ? [[actor, names.get(idOf(actor))!]] : [])))
}

// Item 3.39: every id on a change record -> what it stands for, so whoever
// confirms it can see what they are confirming. Covers the row itself, old
// and new references, ids inside definitions, and who did it.
export async function describeChanges(db: Database, tenantId: string, catalog: Catalog, records: ChangeRecord[]): Promise<Map<string, string>> {
  const describer = new Describer(db, tenantId, catalog)
  const wanted = new Map<string, Set<string>>()
  const add = (entityTypeKey: string, id: string) => wanted.set(entityTypeKey, (wanted.get(entityTypeKey) ?? new Set()).add(id))
  for (const record of records) {
    add(record.entityTypeKey, record.rowId)
    const entityType = await describer.type(record.entityTypeKey)
    for (const values of [record.patch, record.previousValues] as Array<Record<string, unknown> | null>) {
      if (!values) continue
      for (const field of entityType?.fields ?? []) {
        const value = values[field.key]
        if (field.type === 'ref' && field.refEntityTypeKey && isUuid(value)) add(field.refEntityTypeKey, value)
        if (field.type === 'json') idsInside(value, add)
      }
      if (record.entityTypeKey === 'entity_alias' && typeof values.entity_type_key === 'string' && isUuid(values.entity_id)) add(values.entity_type_key, values.entity_id)
    }
  }
  const labels = await actorNames(db, tenantId, records.flatMap((record) => [record.proposedBy, ...(record.decidedBy ? [record.decidedBy] : [])]))
  for (const [entityTypeKey, ids] of wanted) {
    for (const [id, label] of await describer.rows(entityTypeKey, [...ids])) labels.set(id, label)
  }
  return labels
}
