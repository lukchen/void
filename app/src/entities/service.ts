import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { EntityTypeRecord, FieldRecord } from '../catalog/service.js'
import { idColumn, resolveColumn, resolveTable, tenantIdColumn } from '../writer/registry.js'

type Database = NodePgDatabase<Record<string, unknown>>

// Which catalog field(s) hold an entity type's display name, by
// convention (core-entities.ts never deviates from this) — used for
// partial, bilingual text search. An entity type with none of these
// (a join-shaped row like `quote` or `dish_price`) simply isn't
// text-searchable; it's still listable, filterable by its own fields,
// sortable and paginated.
const NAME_FIELD_KEYS = new Set(['name', 'name_zh', 'name_en'])

export interface ListEntityRowsOptions {
  // Exact-match filters, keyed by catalog field key — the same contract
  // the search_<entity> AI tool has always had (tools/execute.ts).
  filters?: Record<string, unknown>
  // Item 3.14: "partial matching in both languages" — an ILIKE across
  // whichever of this entity type's fields are name-shaped.
  query?: string
  limit: number
  offset: number
  sortKey?: string
  sortDir?: 'asc' | 'desc'
}

export interface ListEntityRowsResult {
  rows: Record<string, unknown>[]
  total: number
}

function resolveSortColumn(table: ReturnType<typeof resolveTable>, key: string | undefined) {
  if (!key) return undefined
  try {
    return resolveColumn(table, key)
  } catch {
    return undefined
  }
}

// Item 3.14: one shared implementation behind both the search_<entity> AI
// tool (tools/execute.ts — exact-match filters, fixed limit 100, no
// query/sort: unchanged contract) and the new human-facing list endpoint
// (index.ts — partial match, real offset pagination with a total count,
// sortable). Rule 2's "define once" reasoning applies here too: one place
// builds the WHERE/ORDER BY/LIMIT, not two copies that can drift.
export async function listEntityRows(
  db: Database,
  tenantId: string,
  entityType: EntityTypeRecord & { fields: FieldRecord[] },
  options: ListEntityRowsOptions,
): Promise<ListEntityRowsResult> {
  const table = resolveTable(entityType.key)
  const conditions = [eq(tenantIdColumn(table), tenantId)]

  for (const [key, value] of Object.entries(options.filters ?? {})) {
    conditions.push(eq(resolveColumn(table, key), value))
  }

  if (options.query) {
    const nameColumns = entityType.fields.filter((f) => NAME_FIELD_KEYS.has(f.key)).map((f) => resolveColumn(table, f.key))
    if (nameColumns.length > 0) {
      const likeConditions = nameColumns.map((column) => ilike(column, `%${options.query}%`))
      conditions.push(or(...likeConditions)!)
    }
  }
  const whereClause = and(...conditions)

  const [{ count }] = await (db as any)
    .select({ count: sql<number>`count(*)::int` })
    .from(table)
    .where(whereClause)

  const sortColumn = resolveSortColumn(table, options.sortKey) ?? idColumn(table)
  const rows = await (db as any)
    .select()
    .from(table)
    .where(whereClause)
    .orderBy(options.sortDir === 'desc' ? desc(sortColumn) : asc(sortColumn))
    .limit(options.limit)
    .offset(options.offset)

  return { rows, total: count }
}
