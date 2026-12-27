import { and, eq, getTableColumns, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { FieldRecord } from '../catalog/service.js'
import { idColumn, resolveTable, tenantIdColumn, writeRegistry } from '../writer/registry.js'

type Database = NodePgDatabase<Record<string, unknown>>

// Which catalog field(s) hold an entity type's display name, by
// convention (core-entities.ts never deviates from this). An entity type
// with none of these (a join-shaped row like `quote` or `dish_price`) has
// no name of its own; it is described by what it refers to.
export const NAME_FIELD_KEYS: ReadonlySet<string> = new Set(['name', 'name_zh', 'name_en'])

export interface EntityNames {
  id: string
  // Every name the row has, keyed by catalog field key.
  names: Record<string, string>
  // All of them in one readable string: "小米辣 / bird's eye chili".
  label: string
  // Shown instead of the id for a row that has none yet.
  hint?: string
}

function nameColumns(entityTypeKey: string): AnyPgColumn[] {
  if (!(entityTypeKey in writeRegistry)) return []
  return Object.values(getTableColumns(resolveTable(entityTypeKey))).filter((column) =>
    NAME_FIELD_KEYS.has(column.name),
  ) as AnyPgColumn[]
}

export function labelOf(names: Record<string, string>): string {
  return [...new Set([names.name, names.name_zh, names.name_en].filter((value): value is string => Boolean(value)))].join(' / ')
}

// Names of a core entity type's rows — all of them, or just `ids`. Empty
// for a type whose rows have no name of their own.
export async function loadEntityNames(
  db: Database,
  tenantId: string,
  entityTypeKey: string,
  ids?: readonly string[],
): Promise<Map<string, EntityNames>> {
  const columns = nameColumns(entityTypeKey)
  if (columns.length === 0 || ids?.length === 0) return new Map()
  const table = resolveTable(entityTypeKey)
  const conditions = [eq(tenantIdColumn(table), tenantId)]
  if (ids) conditions.push(inArray(idColumn(table), [...new Set(ids)]))
  const rows: Record<string, string | null>[] = await (db as any)
    .select({ id: idColumn(table), ...Object.fromEntries(columns.map((column) => [column.name, column])) })
    .from(table)
    .where(and(...conditions))
  return new Map(
    rows.map((row) => {
      const names: Record<string, string> = {}
      for (const column of columns) if (row[column.name]) names[column.name] = row[column.name]!
      return [row.id!, { id: row.id!, names, label: labelOf(names) }]
    }),
  )
}

export function groupBy<T, K>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Uuid = `${string}-${string}-${string}-${string}-${string}`
export const isUuid = (value: unknown): value is Uuid => typeof value === 'string' && UUID.test(value)

// Item 3.31: "results use names, not ids". For rows keyed by catalog
// field key, what each `ref` field points at: { ingredient_id: "小米辣 /
// bird's eye chili" }. One query per referenced type, not per row.
export async function loadRefNames(
  db: Database,
  tenantId: string,
  fields: FieldRecord[],
  rows: Record<string, unknown>[],
): Promise<Record<string, string>[]> {
  const result: Record<string, string>[] = rows.map(() => ({}))
  const refFields = fields.filter((f) => f.type === 'ref' && f.refEntityTypeKey)
  const byType = groupBy(refFields, (f) => f.refEntityTypeKey!)
  await Promise.all(
    [...byType].map(async ([entityTypeKey, typeFields]) => {
      const ids = rows.flatMap((row) => typeFields.map((f) => row[f.key])).filter(isUuid)
      const names = await loadEntityNames(db, tenantId, entityTypeKey, ids)
      rows.forEach((row, index) => {
        for (const field of typeFields) {
          const label = names.get(row[field.key] as string)?.label
          if (label) result[index]![field.key] = label
        }
      })
    }),
  )
  return result
}
