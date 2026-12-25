import { getTableColumns } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'
import { channels, dishes, expenses, features, ingredients, orders, quotes, recipeLines, recipes, suppliers } from '../db/schema.js'

// Every core table a writer may target, keyed by its catalog entity type.
// This is the kernel-level "which physical table does this entity type
// live in" glue the catalog's 'ref' fields already assume exists — rule
// 3's exception for core tables (shape is migrated code) means this map
// is itself allowed to be code, not a catalog row.
//
// `feature` isn't one of Stage 1's nine core business tables, but it gets
// the same treatment (a migrated table, registered here) rather than
// living as graph-layer entities: unlike the graph layer (1.6), which
// writes directly with no pending/risk-tier step, Features are explicitly
// "editable by the user or the AI" (item 2.5) — rule 8 applies, and
// routing through Writer is how it gets that for free instead of a new
// mechanism.
export const writeRegistry: Record<string, PgTable> = {
  ingredient: ingredients,
  supplier: suppliers,
  quote: quotes,
  recipe: recipes,
  recipe_line: recipeLines,
  dish: dishes,
  channel: channels,
  order: orders,
  expense: expenses,
  feature: features,
}

export class UnknownEntityTypeError extends Error {
  constructor(entityTypeKey: string) {
    super(`no writer registered for entity type "${entityTypeKey}"`)
    this.name = 'UnknownEntityTypeError'
  }
}

export function resolveTable(entityTypeKey: string): PgTable {
  const table = writeRegistry[entityTypeKey]
  if (!table) throw new UnknownEntityTypeError(entityTypeKey)
  return table
}

// Every registered table carries `id` and `tenant_id` (rule 7) — true by
// construction (core-schema.ts), not re-validated here.
export function idColumn(table: PgTable): AnyPgColumn {
  return (table as unknown as { id: AnyPgColumn }).id
}

export function tenantIdColumn(table: PgTable): AnyPgColumn {
  return (table as unknown as { tenantId: AnyPgColumn }).tenantId
}

// Patches are keyed by catalog field key (snake_case, matching DB column
// names — see src/catalog/core-entities.ts), but Drizzle's typed
// insert/update API expects the table's JS property names. This
// translates one to the other via the table's own column metadata,
// rather than hand-maintaining a second mapping per table.
export function toColumnValues(table: PgTable, patch: Record<string, unknown>): Record<string, unknown> {
  const columns = getTableColumns(table)
  const dbNameToJsName = new Map(Object.entries(columns).map(([jsName, column]) => [column.name, jsName]))

  const values: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch)) {
    const jsName = dbNameToJsName.get(key)
    if (!jsName) throw new Error(`"${key}" is not a column of this entity type`)
    values[jsName] = value
  }
  return values
}

// The inverse of toColumnValues: read a row back out as a patch-shaped
// object, restricted to the given catalog field keys. Used to snapshot
// `previous_values` before an update is applied.
export function toPatch(table: PgTable, row: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const columns = getTableColumns(table)
  const dbNameToJsName = new Map(Object.entries(columns).map(([jsName, column]) => [column.name, jsName]))

  const patch: Record<string, unknown> = {}
  for (const key of keys) {
    const jsName = dbNameToJsName.get(key)
    if (jsName && jsName in row) patch[key] = row[jsName]
  }
  return patch
}
