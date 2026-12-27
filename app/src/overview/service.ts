import { and, eq, isNull, notExists, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { describeAllMissing, type MissingCostInput } from '../blocks/missing.js'
import { calculateDishCost } from '../blocks/dish-cost.js'
import {
  changeRecords,
  dishes,
  ingredients,
  orderLines,
  orders,
  quotes,
  rawFiles,
  recipes,
  suppliers,
} from '../db/schema.js'
import { isEventListenerConnected } from '../events/listener.js'
import { isBossRunning } from '../jobs/boss.js'

type Database = NodePgDatabase<Record<string, unknown>>

export interface NeededAttention {
  pendingChanges: number
  // `costSoFar` is null when not even part of the cost is known.
  dishesWithIncompleteCost: Array<{ id: string; nameZh: string | null; nameEn: string | null; error: string; missing: MissingCostInput[]; costSoFar: string | null }>
  ingredientsWithoutPreferredQuote: Array<{ id: string; nameZh: string | null; nameEn: string | null }>
  unmatchedOrderLines: number
}

// "Imports with failed rows" (the fifth needed-attention item in
// plan/backlog.md 3.15) is deliberately left out here: `raw_files` has no
// status or per-row-error tracking at all yet (item 3.16, not built) —
// there is no real signal to read, and showing a fake "0" would just be
// wrong rather than honest. Logged to plan/backlog.md's Unsorted section
// instead of guessed at.
export async function getNeededAttention(db: Database, tenantId: string, storeId?: string): Promise<NeededAttention> {
  const [pendingRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(changeRecords)
    .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending')))
  const pendingChanges = pendingRow?.count ?? 0

  const dishRows = await db
    .select({ id: dishes.id, nameZh: dishes.nameZh, nameEn: dishes.nameEn })
    .from(dishes)
    // A paused dish needs nothing from anyone until it is back.
    .where(and(eq(dishes.tenantId, tenantId), eq(dishes.paused, false)))

  const dishesWithIncompleteCost: NeededAttention['dishesWithIncompleteCost'] = []
  for (const dish of dishRows) {
    try {
      const { complete, missing, costSoFar } = await calculateDishCost(db, tenantId, dish.id)
      if (!complete) dishesWithIncompleteCost.push({ ...dish, error: describeAllMissing(missing), missing, costSoFar })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      dishesWithIncompleteCost.push({ ...dish, error: message, missing: [], costSoFar: null })
    }
  }

  const ingredientsWithoutPreferredQuote = await db
    .select({ id: ingredients.id, nameZh: ingredients.nameZh, nameEn: ingredients.nameEn })
    .from(ingredients)
    .where(
      and(
        eq(ingredients.tenantId, tenantId),
        eq(ingredients.costsNothing, false),
        notExists(
          db
            .select()
            .from(quotes)
            .where(and(eq(quotes.ingredientId, ingredients.id), eq(quotes.preferred, true))),
        ),
      ),
    )

  const unmatchedConditions = [eq(orders.tenantId, tenantId), isNull(orderLines.dishId)]
  if (storeId) unmatchedConditions.push(eq(orders.storeId, storeId))
  const [unmatchedRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(and(...unmatchedConditions))
  const unmatchedOrderLines = unmatchedRow?.count ?? 0

  return { pendingChanges, dishesWithIncompleteCost, ingredientsWithoutPreferredQuote, unmatchedOrderLines }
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
