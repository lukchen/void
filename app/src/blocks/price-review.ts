import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { changeRecords, dishes, dishPrices } from '../db/schema.js'
import { stores } from '../db/business-schema.js'
import { loadEntityNames } from '../entities/names.js'
import { calculateDishCost, DishCostError } from './dish-cost.js'

type Database = NodePgDatabase<Record<string, unknown>>
type ChangeRecord = typeof changeRecords.$inferSelect

// Item 3.33: the refinement of rule 8. A price where none existed can be
// reviewed with others as one table and approved in one step; replacing a
// price that is in force never can.

export type PriceWarning =
  // Below what one sale costs, before any channel fee.
  | 'below_cost'
  // Far from this dish's other prices (OUTLIER_RATIO).
  | 'far_from_others'
  // Two proposals for the same place: only one can be its first price.
  | 'proposed_twice'

// More than 1.5x the middle of the dish's prices, or that far below it. Delivery menus commonly add 20-35%, which must not warn.
const OUTLIER_RATIO = new Decimal('1.5')

export interface PriceReviewCell {
  changeId: string
  columnKey: string
  price: string
  effectiveAt: string | null
  provenanceId: string | null
  warnings: PriceWarning[]
}

export interface PriceReviewRow {
  dishId: string
  dish: string
  // `complete: false` is a lower bound: a price under it is below cost for
  // certain, one above it may still be. Null: not even that is known.
  cost: { amount: string; complete: boolean } | null
  // Prices in force already (its own price, other channels).
  currentPrices: string[]
  cells: PriceReviewCell[]
}

export interface PriceReview {
  // One per channel (and store, when the price is for one); a dish's own
  // price has neither.
  columns: Array<{ key: string; channel: string | null; store: string | null }>
  rows: PriceReviewRow[]
}

interface ProposedPrice {
  record: ChangeRecord
  dishId: string
  channelId: string | null
  storeId: string | null
  price: string
}

const columnKeyOf = (p: Pick<ProposedPrice, 'channelId' | 'storeId'>) => `${p.channelId ?? ''}|${p.storeId ?? ''}`

// What price a change record would set, or null if it is anything else.
function proposedPrice(record: ChangeRecord): ProposedPrice | null {
  const patch = record.patch as Record<string, unknown>
  if (record.entityTypeKey === 'dish_price' && record.operation === 'create') {
    if (typeof patch.dish_id !== 'string' || typeof patch.channel_id !== 'string' || typeof patch.price !== 'string') return null
    return { record, dishId: patch.dish_id, channelId: patch.channel_id, storeId: (patch.store_id as string | null) ?? null, price: patch.price }
  }
  // Giving a dish its own price for the first time — and nothing else with it.
  if (record.entityTypeKey === 'dish' && record.operation === 'update') {
    const onlyPrice = Object.keys(patch).every((key) => key === 'price' || key === 'provenance_id')
    if (!onlyPrice || typeof patch.price !== 'string') return null
    return { record, dishId: record.rowId, channelId: null, storeId: null, price: patch.price }
  }
  return null
}

// Is there a price in force that this one would replace? A channel-wide
// price counts for a store too, since it is what that store sells at now
// (blocks/pricing.ts's lookup order).
async function replacesPrice(db: Database, tenantId: string, proposed: ProposedPrice): Promise<boolean> {
  if (proposed.channelId === null) {
    const [dish] = await db.select({ price: dishes.price }).from(dishes).where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, proposed.dishId)))
    return dish?.price != null
  }
  const [existing] = await db
    .select({ id: dishPrices.id })
    .from(dishPrices)
    .where(
      and(
        eq(dishPrices.tenantId, tenantId),
        eq(dishPrices.dishId, proposed.dishId),
        eq(dishPrices.channelId, proposed.channelId),
        proposed.storeId ? or(eq(dishPrices.storeId, proposed.storeId), isNull(dishPrices.storeId)) : isNull(dishPrices.storeId),
      ),
    )
    .limit(1)
  return existing !== undefined
}

// For Writer.approve to run inside its own transaction. The dish row is
// locked first, so two approvals of the same dish cannot both find it
// unpriced.
export async function isFirstPrice(db: Database, tenantId: string, record: ChangeRecord): Promise<boolean> {
  const proposed = proposedPrice(record)
  if (!proposed) return false
  await db.select({ id: dishes.id }).from(dishes).where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, proposed.dishId))).for('update')
  return !(await replacesPrice(db, tenantId, proposed))
}

function median(values: Decimal[]): Decimal {
  const sorted = [...values].sort((a, b) => a.comparedTo(b))
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle]! : sorted[middle - 1]!.plus(sorted[middle]!).dividedBy(2)
}

function isFarFromOthers(price: Decimal, others: Decimal[]): boolean {
  if (others.length === 0) return false
  // With only one other price there is no telling which is odd, so both are
  // flagged. From three on, the middle of all of them settles it: one
  // mistyped price must not make the correct ones look wrong.
  const middle = median(others.length === 1 ? others : [price, ...others])
  return price.gt(middle.times(OUTLIER_RATIO)) || price.times(OUTLIER_RATIO).lt(middle)
}

export async function reviewFirstPrices(db: Database, tenantId: string): Promise<PriceReview> {
  const pending = await db
    .select()
    .from(changeRecords)
    .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending'), inArray(changeRecords.entityTypeKey, ['dish_price', 'dish'])))
    .orderBy(changeRecords.proposedAt)
  const candidates = pending.map(proposedPrice).filter((p): p is ProposedPrice => p !== null)
  if (candidates.length === 0) return { columns: [], rows: [] }

  const dishIds = [...new Set(candidates.map((p) => p.dishId))]
  const [dishNames, channelNames, storeRows, dishRows, priceRows] = await Promise.all([
    loadEntityNames(db, tenantId, 'dish', dishIds),
    loadEntityNames(db, tenantId, 'channel'),
    db.select({ id: stores.id, name: stores.name }).from(stores).where(eq(stores.tenantId, tenantId)),
    db.select({ id: dishes.id, price: dishes.price }).from(dishes).where(and(eq(dishes.tenantId, tenantId), inArray(dishes.id, dishIds))),
    db.select().from(dishPrices).where(and(eq(dishPrices.tenantId, tenantId), inArray(dishPrices.dishId, dishIds))).orderBy(dishPrices.effectiveAt),
  ])
  const storeNames = new Map(storeRows.map((row) => [row.id, row.name]))

  const first: ProposedPrice[] = []
  for (const candidate of candidates) {
    // A dish that is itself still pending is approved first, on its own.
    if (dishNames.has(candidate.dishId) && !(await replacesPrice(db, tenantId, candidate))) first.push(candidate)
  }

  const columns = new Map<string, PriceReview['columns'][number]>()
  const rows: PriceReviewRow[] = []
  for (const dishId of dishIds) {
    const proposals = first.filter((p) => p.dishId === dishId)
    if (proposals.length === 0) continue

    // The latest price of each channel and store, plus the dish's own.
    const current = new Map(priceRows.filter((row) => row.dishId === dishId).map((row) => [columnKeyOf(row), row.price]))
    const own = dishRows.find((row) => row.id === dishId)?.price
    if (own != null) current.set('|', own)
    const currentPrices = [...current.values()]

    let cost: PriceReviewRow['cost'] = null
    try {
      const { costSoFar, complete } = await calculateDishCost(db, tenantId, dishId)
      if (costSoFar !== null) cost = { amount: costSoFar, complete }
    } catch (error) {
      if (!(error instanceof DishCostError)) throw error
    }

    rows.push({
      dishId,
      dish: dishNames.get(dishId)!.label,
      cost,
      currentPrices,
      cells: proposals.map((proposal) => {
        const columnKey = columnKeyOf(proposal)
        columns.set(columnKey, {
          key: columnKey,
          channel: proposal.channelId ? (channelNames.get(proposal.channelId)?.label ?? proposal.channelId) : null,
          store: proposal.storeId ? (storeNames.get(proposal.storeId) ?? proposal.storeId) : null,
        })
        const price = new Decimal(proposal.price)
        const others = [...currentPrices, ...proposals.filter((p) => p !== proposal && columnKeyOf(p) !== columnKey).map((p) => p.price)]
        const warnings: PriceWarning[] = []
        if (cost !== null && price.lt(cost.amount)) warnings.push('below_cost')
        if (isFarFromOthers(price, others.map((value) => new Decimal(value)))) warnings.push('far_from_others')
        if (proposals.filter((p) => columnKeyOf(p) === columnKey).length > 1) warnings.push('proposed_twice')
        const patch = proposal.record.patch as Record<string, unknown>
        return {
          changeId: proposal.record.id,
          columnKey,
          price: proposal.price,
          effectiveAt: (patch.effective_at as string | undefined) ?? null,
          provenanceId: (patch.provenance_id as string | undefined) ?? null,
          warnings,
        }
      }),
    })
  }
  return { columns: [...columns.values()], rows }
}
