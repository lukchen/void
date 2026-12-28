import { and, eq, isNull, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { MissingCostInput } from '../blocks/missing.js'
import { calculateDishCost } from '../blocks/dish-cost.js'
import { changeRecords, dishes, ingredients, orderLines, orders, rawFiles, recipes, suppliers } from '../db/schema.js'
import { isEventListenerConnected } from '../events/listener.js'
import { isBossRunning } from '../jobs/boss.js'

type Database = NodePgDatabase<Record<string, unknown>>

// One dish's cost, for the Home page's dish-cost table (item 3.43).
// `missing` is kept (not just a count) so a caller can still say exactly
// what is wrong with this one dish — `get_needed_attention` describes it,
// and the gap grouping below is built from the very same values.
export interface DishCostRow {
  id: string
  nameZh: string | null
  nameEn: string | null
  price: string | null
  complete: boolean
  totalCost: string | null
  // Null only when not even part of the cost is known.
  costSoFar: string | null
  missing: MissingCostInput[]
  // Set only on the rare path where costing itself threw, rather than
  // reporting what is missing (blocks/cost.ts's own contract is that this
  // should not happen) — kept so the AI tool still has something
  // informative to say, without inventing a MissingCostInput kind that
  // is not really one of the kinds in blocks/missing.ts.
  error?: string
}

// One reason a cost is incomplete, shared by however many dishes hit it —
// a shared sub-recipe's missing amount, or an ingredient with no quote,
// is one thing to fix, not one per dish that happens to use it (item
// 3.43: "32 dishes... nearly all the same dozen gaps repeated"). Grouped
// by `(kind, entityTypeKey, id)`, which is already how `calculateCost`
// (blocks/cost.ts) itself dedupes within a single dish, so a sub-recipe
// reached by several dishes reports under the same id each time.
export type AttentionGap = MissingCostInput & { affectedDishIds: string[] }

export interface NeededAttention {
  pendingChanges: number
  dishCosts: DishCostRow[]
  // Most dishes affected first (item 3.43's acceptance: "each cause
  // listed once with the number of dishes it affects").
  gaps: AttentionGap[]
  unmatchedOrderLines: number
}

// "Imports with failed rows" (the fifth needed-attention item in
// plan/backlog.md 3.15) is deliberately left out here: `raw_files` has no
// status or per-row-error tracking at all yet (item 3.16, not built) —
// there is no real signal to read, and showing a fake "0" would just be
// wrong rather than honest. Logged to plan/backlog.md's Unsorted section
// instead of guessed at.
//
// An ingredient with no preferred quote that no active dish's cost
// actually depends on used to be listed here too (a flat, separate
// query). Item 3.43 dropped it: nothing is "affected", so it is not a
// cause that needs the owner's attention on Home — it would just be a
// second, unexplained list repeating part of what the gaps below already
// say.
export async function getNeededAttention(db: Database, tenantId: string, storeId?: string): Promise<NeededAttention> {
  const [pendingRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(changeRecords)
    .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending')))
  const pendingChanges = pendingRow?.count ?? 0

  const dishRows = await db
    .select({ id: dishes.id, nameZh: dishes.nameZh, nameEn: dishes.nameEn, price: dishes.price })
    .from(dishes)
    // A paused dish needs nothing from anyone until it is back.
    .where(and(eq(dishes.tenantId, tenantId), eq(dishes.paused, false)))

  const dishCosts: DishCostRow[] = []
  const gapsByKey = new Map<string, AttentionGap>()
  for (const dish of dishRows) {
    try {
      const { complete, missing, costSoFar, totalCost } = await calculateDishCost(db, tenantId, dish.id)
      dishCosts.push({ ...dish, complete, totalCost, costSoFar, missing })
      for (const item of missing) {
        const key = `${item.kind} ${item.entityTypeKey} ${item.id}`
        const existing = gapsByKey.get(key)
        if (existing) existing.affectedDishIds.push(dish.id)
        else gapsByKey.set(key, { ...item, affectedDishIds: [dish.id] })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      dishCosts.push({ ...dish, complete: false, totalCost: null, costSoFar: null, missing: [], error: message })
    }
  }
  const gaps = [...gapsByKey.values()].sort((a, b) => b.affectedDishIds.length - a.affectedDishIds.length)

  const unmatchedConditions = [eq(orders.tenantId, tenantId), isNull(orderLines.dishId)]
  if (storeId) unmatchedConditions.push(eq(orders.storeId, storeId))
  const [unmatchedRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(and(...unmatchedConditions))
  const unmatchedOrderLines = unmatchedRow?.count ?? 0

  return { pendingChanges, dishCosts, gaps, unmatchedOrderLines }
}

export interface DataSummaryRow {
  entityTypeKey: string
  count: number
  lastUpdated: string | null
}

// "Last updated" per type = the most recent of (a) a row's own creation
// and (b) an approved change to a row of that type — `change_records`
// only has entries for writes that went through the Writer, so a
// directly-seeded table (nothing has ever been approved against it) just
// falls back to (a).
async function lastAppliedChangeAt(db: Database, tenantId: string, entityTypeKey: string): Promise<string | null> {
  const [row] = await db
    .select({ lastApplied: sql<string | null>`max(${changeRecords.appliedAt})` })
    .from(changeRecords)
    .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.entityTypeKey, entityTypeKey)))
  return row?.lastApplied ?? null
}

function latestOf(...timestamps: Array<string | null | undefined>): string | null {
  const present = timestamps.filter((value): value is string => Boolean(value))
  return present.length > 0 ? present.sort().at(-1)! : null
}

export async function getDataSummary(db: Database, tenantId: string): Promise<DataSummaryRow[]> {
  const [ingredientRow, supplierRow, recipeRow, dishRow, orderRow] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int`, lastCreated: sql<string | null>`max(${ingredients.createdAt})` })
      .from(ingredients)
      .where(eq(ingredients.tenantId, tenantId))
      .then(([row]) => row),
    db
      .select({ count: sql<number>`count(*)::int`, lastCreated: sql<string | null>`max(${suppliers.createdAt})` })
      .from(suppliers)
      .where(eq(suppliers.tenantId, tenantId))
      .then(([row]) => row),
    db
      .select({ count: sql<number>`count(*)::int`, lastCreated: sql<string | null>`max(${recipes.createdAt})` })
      .from(recipes)
      .where(eq(recipes.tenantId, tenantId))
      .then(([row]) => row),
    db
      .select({ count: sql<number>`count(*)::int`, lastCreated: sql<string | null>`max(${dishes.createdAt})` })
      .from(dishes)
      .where(eq(dishes.tenantId, tenantId))
      .then(([row]) => row),
    db
      .select({ count: sql<number>`count(*)::int`, lastCreated: sql<string | null>`max(${orders.createdAt})` })
      .from(orders)
      .where(eq(orders.tenantId, tenantId))
      .then(([row]) => row),
  ])

  const [ingredientChanged, supplierChanged, recipeChanged, dishChanged, orderChanged] = await Promise.all([
    lastAppliedChangeAt(db, tenantId, 'ingredient'),
    lastAppliedChangeAt(db, tenantId, 'supplier'),
    lastAppliedChangeAt(db, tenantId, 'recipe'),
    lastAppliedChangeAt(db, tenantId, 'dish'),
    lastAppliedChangeAt(db, tenantId, 'order'),
  ])

  return [
    { entityTypeKey: 'ingredient', count: ingredientRow?.count ?? 0, lastUpdated: latestOf(ingredientRow?.lastCreated, ingredientChanged) },
    { entityTypeKey: 'supplier', count: supplierRow?.count ?? 0, lastUpdated: latestOf(supplierRow?.lastCreated, supplierChanged) },
    { entityTypeKey: 'recipe', count: recipeRow?.count ?? 0, lastUpdated: latestOf(recipeRow?.lastCreated, recipeChanged) },
    { entityTypeKey: 'dish', count: dishRow?.count ?? 0, lastUpdated: latestOf(dishRow?.lastCreated, dishChanged) },
    { entityTypeKey: 'order', count: orderRow?.count ?? 0, lastUpdated: latestOf(orderRow?.lastCreated, orderChanged) },
  ]
}

export interface SystemStatus {
  database: boolean
  jobWorker: boolean
  liveConnection: boolean
  lastFileReceivedAt: string | null
}

// "Last successful import" (plan/backlog.md 3.15) can't be reported
// precisely yet either, for the same reason as the needed-attention item
// above: `raw_files` has no success/failure status. `receivedAt` is a
// true fact (when a file last arrived) but conflates "received" with
// "successfully processed" — reported under its own honest name here,
// not as "last successful import".
export async function getSystemStatus(db: Database, tenantId: string): Promise<SystemStatus> {
  let database = true
  try {
    await db.execute(sql`select 1`)
  } catch {
    database = false
  }

  const [row] = await db
    .select({ lastReceived: sql<string | null>`max(${rawFiles.receivedAt})` })
    .from(rawFiles)
    .where(eq(rawFiles.tenantId, tenantId))

  return {
    database,
    jobWorker: isBossRunning(),
    liveConnection: isEventListenerConnected(),
    lastFileReceivedAt: row?.lastReceived ?? null,
  }
}
