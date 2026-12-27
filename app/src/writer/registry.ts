import { getTableColumns } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'
import { catalogUnitConversions, catalogYieldRatios, channelFees, channels, dishComponents, dishOptionGroups, dishPrices, dishes, entityAliases, expenses, features, ingredientCategories, ingredients, menuCategories, optionChanges, optionGroups, optionPrices, options, orderLineOptions, orderLines, orders, outputs, provenance, quotes, rawFiles, recipeLines, recipes, stores, suppliers, triggers, views } from '../db/schema.js'

// Every core table a writer may target, keyed by its catalog entity type.
// This is the kernel-level "which physical table does this entity type
// live in" glue the catalog's 'ref' fields already assume exists — rule
// 3's exception for core tables (shape is migrated code) means this map
// is itself allowed to be code, not a catalog row.
//
// `feature`, `view`, `trigger`, `output` and `entity_alias` aren't among
// Stage 1's nine core business tables, but they get the same treatment (a
// migrated table, registered here) rather than living as graph-layer
// entities: unlike the graph layer (1.6), which writes directly with no
// pending/risk-tier step, all five are explicitly "editable by the user
// or the AI" (items 2.5/2.7/2.8/2.9/1.7) — rule 8 applies, and routing
// through Writer is how that comes for free instead of a new mechanism.
// `resolveTable` also doubles as the View block's (2.7) "is this entity
// type real, and is it a core table" check — a View over an entity type
// not in this map fails with the same UnknownEntityTypeError a Writer
// call would.
//
// `raw_file` and `provenance` (item 3.1) join the same map for the same
// reason, even though they're insert-only (writer/service.ts's
// IMMUTABLE_ENTITY_TYPES blocks `update`) — before this, calling the
// generated `create_raw_file`/`create_provenance` tools silently fell
// through to the graph layer instead of these real tables.
//
// `store` (item 3.6) joins it too, for the same "a core table gets the
// same treatment" reasoning — but `business`, `user` and `membership`
// deliberately do NOT: adding a store is business data the AI can
// reasonably propose; adding a business, a user or a membership is an
// access-control operation with no risk-tier/pending story yet (that
// waits on 3.9/3.11), so it stays outside this map for now.
//
// `order_line` and `dish_price` (item 3.7) are ordinary business data
// too — an order line is frozen at creation (rule 6), and a dish price
// change is confirm-tier via `dish_price`'s own `createRiskTier` (see
// catalog/core-entities.ts), not anything special about this map.
export const writeRegistry: Record<string, PgTable> = {
  ingredient_category: ingredientCategories,
  ingredient: ingredients,
  supplier: suppliers,
  quote: quotes,
  recipe: recipes,
  recipe_line: recipeLines,
  menu_category: menuCategories,
  dish: dishes,
  option_group: optionGroups,
  option: options,
  option_change: optionChanges,
  dish_option_group: dishOptionGroups,
  dish_component: dishComponents,
  channel: channels,
  channel_fee: channelFees,
  order: orders,
  order_line: orderLines,
  order_line_option: orderLineOptions,
  dish_price: dishPrices,
  option_price: optionPrices,
  expense: expenses,
  feature: features,
  view: views,
  trigger: triggers,
  output: outputs,
  entity_alias: entityAliases,
  raw_file: rawFiles,
  provenance: provenance,
  store: stores,
  // Item 3.20: the unit-conversion/yield-loss domain blocks' own tables
  // (src/blocks/unit-conversion.ts, src/blocks/yield-loss.ts), fronted by
  // the same generic Writer path as any other entity type — see
  // src/catalog/unit-conversion-entities.ts.
  unit_conversion: catalogUnitConversions,
  yield_ratio: catalogYieldRatios,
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

// Resolves one column by its catalog field key (snake_case DB column
// name) rather than its JS property name — used by the View block (2.7)
// to build a dynamic select/filter/sort without hand-written SQL.
export function resolveColumn(table: PgTable, fieldKey: string): AnyPgColumn {
  const columns = getTableColumns(table)
  for (const column of Object.values(columns)) {
    if ((column as AnyPgColumn).name === fieldKey) return column as AnyPgColumn
  }
  throw new Error(`"${fieldKey}" is not a column of this entity type`)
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
