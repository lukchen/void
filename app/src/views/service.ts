import { and, asc, desc, eq } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { runCalculationField } from '../features/calculation.js'
import { views } from '../db/schema.js'
import { resolveColumn, resolveTable, tenantIdColumn } from '../writer/registry.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class ViewError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ViewError'
  }
}

export type ViewRecord = typeof views.$inferSelect

// One row-derived id feeds the block, plus whatever's fixed for every
// row — not a general multi-param mapping (v1; extend once a real View
// needs more than one row-derived param). `result_field` names which
// field of the block's result becomes this row's `output_key` — the
// View executor stays block-agnostic rather than hardcoding, say,
// cost_aggregation's `totalCost` by name.
const viewCalculationSpec = z.object({
  block_type: z.literal('calculation'),
  block_key: z.string().min(1),
  output_key: z.string().min(1),
  result_field: z.string().min(1),
  row_field: z.string().min(1),
  row_param: z.string().min(1),
  static_params: z.record(z.string(), z.unknown()).default({}),
})

const viewSort = z.object({ field: z.string().min(1), direction: z.enum(['asc', 'desc']) })

export async function loadView(db: Database, tenantId: string, key: string): Promise<ViewRecord> {
  const [row] = await db
    .select()
    .from(views)
    .where(and(eq(views.tenantId, tenantId), eq(views.key, key)))
    .limit(1)
  if (!row) throw new ViewError(`no view "${key}"`)
  return row
}

// Executes a View (item 2.7) through the same no-raw-SQL path as 1.8's
// generated tools (rule 4): Drizzle's typed query builder for the rows
// (`resolveTable`/`resolveColumn`, the same registry the Writer uses),
// then the Calculation block registry (2.5) for each row's attached
// calculation. A calculation is never joined in SQL because its output
// usually isn't a column at all — a dish's cost is computed, not stored.
export async function executeView(db: Database, tenantId: string, key: string): Promise<Record<string, unknown>[]> {
  const view = await loadView(db, tenantId, key)
  const table = resolveTable(view.entityTypeKey)

  const fields = z.array(z.string().min(1)).parse(view.fields)
  const calculations = z.array(viewCalculationSpec).parse(view.calculations)
  const filter = z.record(z.string(), z.unknown()).parse(view.filter)
  const sort = view.sort ? viewSort.parse(view.sort) : null

  const projectedKeys = new Set<string>(fields)
  for (const calc of calculations) projectedKeys.add(calc.row_field)

  const projection: Record<string, AnyPgColumn> = {}
  // `id` is structural, not a catalog field, but every table has it — and a
  // per-row calculation like `dish_cost` takes the row itself, not one of
  // its references. resolveColumn finds it like any other column.
  for (const fieldKey of projectedKeys) projection[fieldKey] = resolveColumn(table, fieldKey)

  const conditions = [eq(tenantIdColumn(table), tenantId)]
  for (const [fieldKey, value] of Object.entries(filter)) conditions.push(eq(resolveColumn(table, fieldKey), value))

  // `table`'s own row shape is erased here for the same reason it is in
  // Writer (src/writer/service.ts): one dynamic query path for any
  // entity type in the registry, rather than one per entity type.
  let query = (db as any).select(projection).from(table).where(and(...conditions))
  if (sort) {
    const sortColumn = resolveColumn(table, sort.field)
    query = query.orderBy(sort.direction === 'desc' ? desc(sortColumn) : asc(sortColumn))
  }
  const rows: Record<string, unknown>[] = await query

  // Item 3.14: "a dish whose cost cannot be computed says which ingredient
  // has no quote... `executeView` must report per row instead" of one bad
  // row (e.g. a missing quote) failing the entire list. A calculation's
  // error becomes a sentinel `_error` field on that row alone — every
  // other row still gets its real calculated values. A result that is only
  // partly known says why in `_incomplete` (item 3.34).
  const results: Record<string, unknown>[] = []
  for (const row of rows) {
    const output: Record<string, unknown> = {}
    for (const fieldKey of fields) output[fieldKey] = row[fieldKey]

    try {
      for (const calc of calculations) {
        const params = { ...calc.static_params, [calc.row_param]: row[calc.row_field] }
        const { value, incomplete } = await runCalculationField(db, tenantId, calc.block_key, params, calc.result_field)
        output[calc.output_key] = value
        if (incomplete) output._incomplete = incomplete
      }
    } catch (error) {
      output._error = error instanceof Error ? error.message : String(error)
    }

    results.push(output)
  }

  return results
}
