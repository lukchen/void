import { and, eq, gte, lt, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { channels, orderLines, orders, stores } from '../db/schema.js'
import { resolveRangeBounds, type SalesRange } from './timezone.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class SalesSummaryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SalesSummaryError'
  }
}

// One metric, one definition (rule 5): "gross sales" is the sum of
// `order_lines.line_total` — the actual revenue recorded per sold line,
// frozen at order time. Not `orders.subtotal`: that column is nullable
// (not every platform report breaks a total down the same way) and
// "items sold" already has to come from `order_lines.quantity`, so
// sourcing both from the same, always-populated table keeps them
// consistent with each other. Excludes tax, tip, discount and platform
// fees — those live on `orders`, not `order_lines`, and margin/profit are
// explicitly out of scope for this item (plan/backlog.md 3.15).
export interface SalesTotals {
  orders: number
  itemsSold: string
  grossSales: string
}

export interface SalesByStore extends SalesTotals {
  storeId: string
  storeName: string
  timezone: string
  rangeFrom: string
  rangeTo: string
}

export interface SalesByChannel extends SalesTotals {
  channelId: string
  channelKey: string
}

export interface SalesSummaryResult {
  byStore: SalesByStore[]
  byChannel: SalesByChannel[]
  total: SalesTotals
}

export interface SalesSummaryParams {
  storeId?: string
  range: SalesRange
  now?: Date
}

function emptyTotals(): SalesTotals {
  return { orders: 0, itemsSold: '0', grossSales: '0' }
}

function addTotals(a: SalesTotals, b: SalesTotals): SalesTotals {
  return {
    orders: a.orders + b.orders,
    itemsSold: new Decimal(a.itemsSold).plus(b.itemsSold).toString(),
    grossSales: new Decimal(a.grossSales).plus(b.grossSales).toString(),
  }
}

// Orders with no `store_id` (rows predating item 3.6, or an import gap)
// can't be placed in a per-store breakdown and are deliberately excluded
// here — this block only ever sees orders joined through a tenant's own
// `stores` rows.
//
// Runs one query per store rather than one query across all stores: each
// store can be in a different timezone, so "today" is a different UTC
// window per store — summing N small per-store queries in JS is far
// simpler than one query with a per-row computed boundary, and a
// restaurant business has a handful of stores, not thousands.
export async function salesSummary(db: Database, tenantId: string, params: SalesSummaryParams): Promise<SalesSummaryResult> {
  const now = params.now ?? new Date()
  const storeRows = await db
    .select({ id: stores.id, name: stores.name, timezone: stores.timezone })
    .from(stores)
    .where(params.storeId ? and(eq(stores.tenantId, tenantId), eq(stores.id, params.storeId)) : eq(stores.tenantId, tenantId))
  if (params.storeId && storeRows.length === 0) {
    throw new SalesSummaryError(`no store "${params.storeId}" for this tenant`)
  }

  const byStore: SalesByStore[] = []
  const byChannelMap = new Map<string, SalesByChannel>()
  let total = emptyTotals()

  for (const store of storeRows) {
    const { from, to } = resolveRangeBounds(params.range, store.timezone, now)

    const rows = await db
      .select({
        channelId: orders.channelId,
        channelKey: channels.key,
        orderCount: sql<number>`count(distinct ${orders.id})::int`,
        itemsSold: sql<string>`coalesce(sum(${orderLines.quantity}), 0)`,
        grossSales: sql<string>`coalesce(sum(${orderLines.lineTotal}), 0)`,
      })
      .from(orders)
      .innerJoin(orderLines, eq(orderLines.orderId, orders.id))
      .innerJoin(channels, eq(channels.id, orders.channelId))
      .where(and(eq(orders.tenantId, tenantId), eq(orders.storeId, store.id), gte(orders.orderedAt, from), lt(orders.orderedAt, to)))
      .groupBy(orders.channelId, channels.key)

    let storeTotal = emptyTotals()
    for (const row of rows) {
      const rowTotals: SalesTotals = { orders: row.orderCount, itemsSold: row.itemsSold, grossSales: row.grossSales }
      storeTotal = addTotals(storeTotal, rowTotals)
      const existing = byChannelMap.get(row.channelId) ?? { channelId: row.channelId, channelKey: row.channelKey, ...emptyTotals() }
      byChannelMap.set(row.channelId, { ...existing, ...addTotals(existing, rowTotals) })
    }

    byStore.push({
      storeId: store.id,
      storeName: store.name,
      timezone: store.timezone,
      rangeFrom: from.toISOString(),
      rangeTo: to.toISOString(),
      ...storeTotal,
    })
    total = addTotals(total, storeTotal)
  }

  return { byStore, byChannel: Array.from(byChannelMap.values()), total }
}
