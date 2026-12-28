import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { changeRecords, dishComponents, dishes, dishOptionGroups, dishPrices, optionPrices, options } from '../db/schema.js'
import { stores } from '../db/business-schema.js'
import { loadEntityNames } from '../entities/names.js'
import { CostCache } from './cost-cache.js'
import { DishChoiceError } from './dish-choices.js'
import { calculateDishCost, DishCostError } from './dish-cost.js'
import { describeOption, optionGainOnDish } from './dish-options.js'
import { PricingError, resolveDishPrice } from './pricing.js'

type Database = NodePgDatabase<Record<string, unknown>>
type ChangeRecord = typeof changeRecords.$inferSelect

// Item 3.33: the refinement of rule 8. A price where none existed can be
// reviewed with others as one table and approved in one step; replacing a
// price that is in force never can.

export type PriceWarning =
  // Below what one sale costs, before any channel fee.
  | 'below_cost'
  // An option's extra price: with it, a dish that offers it would sell
  // below what it costs (item 3.42). A free choice alone is normal.
  | 'dish_below_cost'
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
  proposedBy: string
  proposedAt: string
  warnings: PriceWarning[]
  // For 'dish_below_cost': which dishes.
  dishesBelowCost: string[]
}

export interface PriceReviewRow {
  // A dish, or an option's extra price (item 3.37).
  kind: 'dish' | 'option'
  id: string
  name: string
  // The part of the menu a dish is in.
  category: string | null
  // What one costs. `complete: false` is a lower bound: a price under it is below cost for
  // certain, one above it may still be. Null: not even that is known.
  cost: { amount: string; complete: boolean } | null
  // Prices in force already (its own price, other channels).
  currentPrices: string[]
  // A dish's own price, in force. What each column is compared with.
  ownPrice: string | null
  cells: PriceReviewCell[]
  // Item 3.42: where this dish departs from what most do in a column.
  // `difference` null: it has no price there, though it has on others.
  odd: Array<{ columnKey: string; difference: string | null }>
}

export interface PriceReview {
  // One per channel (and store, when the price is for one); a price that
  // holds wherever there is no other has neither.
  // `usualDifference`: what most dishes add to their own price here. Null
  // when there is no such rule to speak of.
  columns: Array<{ key: string; channel: string | null; store: string | null; usualDifference: string | null }>
  rows: PriceReviewRow[]
}

export interface ProposedPrice {
  record: ChangeRecord
  kind: 'dish' | 'option'
  // Of the dish or option.
  id: string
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
    return { record, kind: 'dish', id: patch.dish_id, channelId: patch.channel_id, storeId: (patch.store_id as string | null) ?? null, price: patch.price }
  }
  if (record.entityTypeKey === 'option_price' && record.operation === 'create') {
    if (typeof patch.option_id !== 'string' || typeof patch.price !== 'string') return null
    return { record, kind: 'option', id: patch.option_id, channelId: (patch.channel_id as string | null) ?? null, storeId: (patch.store_id as string | null) ?? null, price: patch.price }
  }
  // Giving a dish its own price for the first time — and nothing else with it.
  if (record.entityTypeKey === 'dish' && record.operation === 'update') {
    const onlyPrice = Object.keys(patch).every((key) => key === 'price' || key === 'provenance_id')
    if (!onlyPrice || typeof patch.price !== 'string') return null
    return { record, kind: 'dish', id: record.rowId, channelId: null, storeId: null, price: patch.price }
  }
  return null
}

// Is there a price in force that this one would replace? A channel-wide
// price counts for a store too, since it is what that store sells at now
// (blocks/pricing.ts's lookup order).
async function replacesPrice(db: Database, tenantId: string, proposed: ProposedPrice): Promise<boolean> {
  if (proposed.kind === 'option') {
    const orWider = (column: AnyPgColumn, id: string | null) => (id ? or(eq(column, id), isNull(column)) : isNull(column))
    const [existing] = await db
      .select({ id: optionPrices.id })
      .from(optionPrices)
      .where(and(eq(optionPrices.tenantId, tenantId), eq(optionPrices.optionId, proposed.id), orWider(optionPrices.channelId, proposed.channelId), orWider(optionPrices.storeId, proposed.storeId)))
      .limit(1)
    return existing !== undefined
  }
  if (proposed.channelId === null) {
    const [dish] = await db.select({ price: dishes.price }).from(dishes).where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, proposed.id)))
    return dish?.price != null
  }
  const [existing] = await db
    .select({ id: dishPrices.id })
    .from(dishPrices)
    .where(
      and(
        eq(dishPrices.tenantId, tenantId),
        eq(dishPrices.dishId, proposed.id),
        eq(dishPrices.channelId, proposed.channelId),
        proposed.storeId ? or(eq(dishPrices.storeId, proposed.storeId), isNull(dishPrices.storeId)) : isNull(dishPrices.storeId),
      ),
    )
    .limit(1)
  return existing !== undefined
}

// Same check as `replacesPrice`, against rows the caller already has in
// memory instead of a fresh query — for `reviewFirstPrices` below, which
// reads its own consistent snapshot once per request (rule 6/9: nothing
// here is an approval, so there is no lock to respect). `replacesPrice`
// itself stays a live, per-row query: `Writer.approve` needs it correct
// under the lock it takes at approval time, not a snapshot from earlier.
function replacesPriceFrom(
  proposed: ProposedPrice,
  dishPriceRows: Array<{ dishId: string; channelId: string; storeId: string | null }>,
  optionPriceRows: Array<{ optionId: string; channelId: string | null; storeId: string | null }>,
  dishOwnPrices: Map<string, string | null>,
): boolean {
  if (proposed.kind === 'option') {
    const orWider = (value: string | null, id: string | null) => (id ? value === id || value === null : value === null)
    return optionPriceRows.some((row) => row.optionId === proposed.id && orWider(row.channelId, proposed.channelId) && orWider(row.storeId, proposed.storeId))
  }
  if (proposed.channelId === null) return dishOwnPrices.get(proposed.id) != null
  return dishPriceRows.some(
    (row) => row.dishId === proposed.id && row.channelId === proposed.channelId && (proposed.storeId ? row.storeId === proposed.storeId || row.storeId === null : row.storeId === null),
  )
}

// For Writer.approve to run inside its own transaction. The dish (or
// option) is locked first, so two approvals of the same one cannot both find it
// unpriced.
// Item 3.42: of these pending changes, the ones that set a first price.
export async function pendingFirstPrices(db: Database, tenantId: string, records: ChangeRecord[]): Promise<ProposedPrice[]> {
  const first: ProposedPrice[] = []
  for (const record of records) {
    const proposed = proposedPrice(record)
    if (proposed && !(await replacesPrice(db, tenantId, proposed))) first.push(proposed)
  }
  return first
}

// The price a change would take the place of, if it is a price and there
// is one.
export async function priceInForceAt(db: Database, tenantId: string, record: ChangeRecord): Promise<string | null> {
  const proposed = proposedPrice(record)
  if (!proposed) return null
  if (proposed.kind === 'option') {
    const orWider = (column: AnyPgColumn, id: string | null) => (id ? or(eq(column, id), isNull(column)) : isNull(column))
    const [row] = await db
      .select({ price: optionPrices.price })
      .from(optionPrices)
      .where(and(eq(optionPrices.tenantId, tenantId), eq(optionPrices.optionId, proposed.id), orWider(optionPrices.channelId, proposed.channelId), orWider(optionPrices.storeId, proposed.storeId)))
      .orderBy(desc(optionPrices.effectiveAt))
      .limit(1)
    return row?.price ?? null
  }
  if (proposed.channelId === null) {
    const previous = (record.previousValues as Record<string, unknown> | null)?.price
    return typeof previous === 'string' ? previous : null
  }
  try {
    const resolved = await resolveDishPrice(db, tenantId, proposed.id, proposed.channelId, proposed.storeId)
    return resolved.source === 'dish_base' ? null : resolved.price
  } catch (error) {
    if (error instanceof PricingError) return null
    throw error
  }
}

// Dishes that would sell below cost with this option at this extra price:
// the dishes that offer it, and the combos those are part of. Each is
// costed with the option chosen and everything else as it comes.
async function dishesBelowCostWith(
  db: Database,
  tenantId: string,
  proposed: ProposedPrice,
  dishRows: Map<string, { name: string; price: string | null }>,
  // Shared by the whole review: a dish's cost, by dish and what is chosen.
  costs: Map<string, Promise<string | null>>,
  costAsItComes: (dishId: string) => Promise<string | null>,
  cache: CostCache,
): Promise<string[]> {
  const memo = (key: string, work: () => Promise<string | null>) => {
    if (!costs.has(key)) costs.set(key, work())
    return costs.get(key)!
  }
  const costOf = (dishId: string, choices: Array<{ optionId: string; componentId: string | null }>) =>
    memo(`${dishId}|${choices.map((choice) => `${choice.optionId}@${choice.componentId ?? ''}`).join()}`, () =>
      calculateDishCost(db, tenantId, dishId, { choices }, cache).then(
        (cost) => cost.costSoFar,
        (error: unknown) => {
          // Paused, or needs more than one choice: nothing to say.
          if (error instanceof DishCostError || error instanceof DishChoiceError) return null
          throw error
        },
      ),
    )

  const [option] = await db.select({ groupId: options.optionGroupId }).from(options).where(and(eq(options.tenantId, tenantId), eq(options.id, proposed.id)))
  if (!option) return []
  const offering = await db
    .select({ dishId: dishOptionGroups.dishId })
    .from(dishOptionGroups)
    .where(and(eq(dishOptionGroups.tenantId, tenantId), eq(dishOptionGroups.optionGroupId, option.groupId)))
  const within =
    offering.length === 0
      ? []
      : await db
          .select({ dishId: dishComponents.dishId, componentId: dishComponents.id, of: dishComponents.componentDishId, quantity: dishComponents.quantity })
          .from(dishComponents)
          .where(and(eq(dishComponents.tenantId, tenantId), inArray(dishComponents.componentDishId, offering.map((row) => row.dishId))))
  const places = [...offering.map((row) => ({ dishId: row.dishId, componentId: null as string | null, of: row.dishId, quantity: '1' })), ...within]
  const below: string[] = []
  for (const { dishId, componentId, of, quantity } of places) {
    const dish = dishRows.get(dishId)
    if (!dish) continue
    let sellsAt = dish.price
    if (proposed.channelId) {
      try {
        sellsAt = (await resolveDishPrice(db, tenantId, dishId, proposed.channelId, proposed.storeId)).price
      } catch (error) {
        if (!(error instanceof PricingError)) throw error
        sellsAt = null
      }
    }
    if (sellsAt === null) continue
    const takes = new Decimal(sellsAt).plus(proposed.price)
    // With the option it costs at most what it costs as it comes, plus what
    // the option puts in. Where the price covers that, there is nothing
    // more to work out; most places end here.
    const [asItComes, gain] = await Promise.all([costAsItComes(dishId), memo(`gain|${of}|${proposed.id}`, () => optionGainOnDish(db, tenantId, of, proposed.id, cache))])
    if (asItComes !== null && gain !== null && !takes.lt(new Decimal(gain).times(quantity).plus(asItComes))) continue
    const cost = await costOf(dishId, [{ optionId: proposed.id, componentId }])
    if (cost !== null && takes.lt(cost) && !below.includes(dish.name)) below.push(dish.name)
  }
  return below
}

// What most of them are, if more than half agree.
function mostCommon(values: string[]): string | null {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  const [top] = [...counts].sort((a, b) => b[1] - a[1])
  return top && values.length >= 3 && top[1] * 2 > values.length ? top[0] : null
}

export async function isFirstPrice(db: Database, tenantId: string, record: ChangeRecord): Promise<boolean> {
  const proposed = proposedPrice(record)
  if (!proposed) return false
  const table = proposed.kind === 'dish' ? dishes : options
  await db.select({ id: table.id }).from(table).where(and(eq(table.tenantId, tenantId), eq(table.id, proposed.id))).for('update')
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
    .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending'), inArray(changeRecords.entityTypeKey, ['dish_price', 'dish', 'option_price'])))
    .orderBy(changeRecords.proposedAt)
  const candidates = pending.map(proposedPrice).filter((p): p is ProposedPrice => p !== null)
  if (candidates.length === 0) return { columns: [], rows: [] }

  const dishIds = [...new Set(candidates.filter((p) => p.kind === 'dish').map((p) => p.id))]
  const optionIds = [...new Set(candidates.filter((p) => p.kind === 'option').map((p) => p.id))]
  const [dishNames, channelNames, storeRows, dishRows, dishPriceRows, optionPriceRows] = await Promise.all([
    loadEntityNames(db, tenantId, 'dish', dishIds),
    loadEntityNames(db, tenantId, 'channel'),
    db.select({ id: stores.id, name: stores.name }).from(stores).where(eq(stores.tenantId, tenantId)),
    db.select({ id: dishes.id, price: dishes.price, categoryId: dishes.menuCategoryId }).from(dishes).where(and(eq(dishes.tenantId, tenantId), inArray(dishes.id, dishIds))),
    db.select().from(dishPrices).where(and(eq(dishPrices.tenantId, tenantId), inArray(dishPrices.dishId, dishIds))).orderBy(dishPrices.effectiveAt),
    db.select().from(optionPrices).where(and(eq(optionPrices.tenantId, tenantId), inArray(optionPrices.optionId, optionIds))).orderBy(optionPrices.effectiveAt),
  ])
  const categoryNames = await loadEntityNames(db, tenantId, 'menu_category')
  const storeNames = new Map(storeRows.map((row) => [row.id, row.name]))
  const dishOwnPrices = new Map(dishRows.map((row) => [row.id, row.price]))
  const allDishes = await db.select({ id: dishes.id, nameZh: dishes.nameZh, nameEn: dishes.nameEn, price: dishes.price }).from(dishes).where(and(eq(dishes.tenantId, tenantId), eq(dishes.paused, false)))
  const dishInfo = new Map(allDishes.map((dish) => [dish.id, { name: dish.nameZh || dish.nameEn || dish.id, price: dish.price }]))
  const optionCosts = new Map<string, Promise<string | null>>()
  // Each dish is costed once, however often the review needs it. Item 3.50:
  // one `CostCache` shared by every one of those dishes, so the unit-
  // conversion table and a sub-recipe or ingredient more than one shares
  // are each read once for the whole review, not once per dish.
  const cache = new CostCache(db, tenantId)
  const dishCosts = new Map<string, Promise<PriceReviewRow['cost']>>()
  const dishCost = (id: string) => {
    if (!dishCosts.has(id)) {
      dishCosts.set(
        id,
        calculateDishCost(db, tenantId, id, {}, cache).then(
          ({ costSoFar, complete }) => (costSoFar === null ? null : { amount: costSoFar, complete }),
          (error: unknown) => {
            if (error instanceof DishCostError) return null
            throw error
          },
        ),
      )
    }
    return dishCosts.get(id)!
  }

  // Name and cost of what is priced; null while it is itself still pending
  // (that is approved first, on its own).
  const describe = async (kind: 'dish' | 'option', id: string): Promise<Pick<PriceReviewRow, 'name' | 'cost'> | null> => {
    if (kind === 'option') return describeOption(db, tenantId, id, cache)
    const name = dishNames.get(id)?.label
    if (name === undefined) return null
    return { name, cost: await dishCost(id) }
  }

  const dishHasPrice = new Set(dishPriceRows.map((row) => `${row.dishId}|${columnKeyOf(row)}`))
  const columns = new Map<string, PriceReview['columns'][number]>()
  const rows: PriceReviewRow[] = []
  for (const { kind, id } of [...dishIds.map((id) => ({ kind: 'dish' as const, id })), ...optionIds.map((id) => ({ kind: 'option' as const, id }))]) {
    const proposals: ProposedPrice[] = []
    for (const candidate of candidates) {
      if (candidate.kind === kind && candidate.id === id && !replacesPriceFrom(candidate, dishPriceRows, optionPriceRows, dishOwnPrices)) proposals.push(candidate)
    }
    if (proposals.length === 0) continue
    const described = await describe(kind, id)
    if (!described) continue
    const { cost } = described

    // The latest price of each channel and store, plus the dish's own.
    const priceRows = kind === 'dish' ? dishPriceRows.filter((row) => row.dishId === id) : optionPriceRows.filter((row) => row.optionId === id)
    const current = new Map(priceRows.map((row) => [columnKeyOf(row), row.price]))
    const dishRow = kind === 'dish' ? dishRows.find((row) => row.id === id) : undefined
    const own = dishRow?.price
    if (own != null) current.set('|', own)
    const currentPrices = [...current.values()]
    const below = new Map<ProposedPrice, string[]>()
    // An extra that is charged for is compared with what it costs. One that
    // is free is part of the dish, so the whole dish is looked at (item 3.42).
    if (kind === 'option') {
      for (const proposal of proposals)
        if (new Decimal(proposal.price).isZero()) below.set(proposal, await dishesBelowCostWith(db, tenantId, proposal, dishInfo, optionCosts, async (dishId) => (await dishCost(dishId))?.amount ?? null, cache))
    }

    rows.push({
      kind,
      id,
      ...described,
      category: dishRow?.categoryId ? (categoryNames.get(dishRow.categoryId)?.label ?? null) : null,
      currentPrices,
      ownPrice: own ?? null,
      odd: [],
      cells: proposals.map((proposal) => {
        const columnKey = columnKeyOf(proposal)
        columns.set(columnKey, {
          key: columnKey,
          channel: proposal.channelId ? (channelNames.get(proposal.channelId)?.label ?? proposal.channelId) : null,
          store: proposal.storeId ? (storeNames.get(proposal.storeId) ?? proposal.storeId) : null,
          usualDifference: null,
        })
        const price = new Decimal(proposal.price)
        const others = [...currentPrices, ...proposals.filter((p) => p !== proposal && columnKeyOf(p) !== columnKey).map((p) => p.price)]
        const warnings: PriceWarning[] = []
        if ((kind === 'dish' || !price.isZero()) && cost !== null && price.lt(cost.amount)) warnings.push('below_cost')
        const dishesBelowCost = below.get(proposal) ?? []
        if (dishesBelowCost.length > 0) warnings.push('dish_below_cost')
        if (isFarFromOthers(price, others.map((value) => new Decimal(value)))) warnings.push('far_from_others')
        if (proposals.filter((p) => columnKeyOf(p) === columnKey).length > 1) warnings.push('proposed_twice')
        const patch = proposal.record.patch as Record<string, unknown>
        return {
          changeId: proposal.record.id,
          columnKey,
          price: proposal.price,
          effectiveAt: (patch.effective_at as string | undefined) ?? null,
          provenanceId: (patch.provenance_id as string | undefined) ?? null,
          proposedBy: proposal.record.proposedBy,
          proposedAt: proposal.record.proposedAt.toISOString(),
          warnings,
          dishesBelowCost,
        }
      }),
    })
  }
  // Item 3.42: the rule first, then only what departs from it.
  const reviewedDishes = rows.filter((row) => row.kind === 'dish')
  const difference = (row: PriceReviewRow, columnKey: string): string | null => {
    const cell = row.cells.find((candidate) => candidate.columnKey === columnKey)
    return cell && row.ownPrice !== null ? new Decimal(cell.price).minus(row.ownPrice).toString() : null
  }
  for (const column of columns.values()) {
    if (column.key === '|') continue
    column.usualDifference = mostCommon(reviewedDishes.map((row) => difference(row, column.key)).filter((value): value is string => value !== null))
    for (const row of reviewedDishes) {
      const own = difference(row, column.key)
      if (own !== null) {
        if (column.usualDifference !== null && own !== column.usualDifference) row.odd.push({ columnKey: column.key, difference: own })
      } else if (!row.cells.some((cell) => cell.columnKey === column.key) && row.cells.some((cell) => cell.columnKey !== '|') && !dishHasPrice.has(`${row.id}|${column.key}`)) {
        row.odd.push({ columnKey: column.key, difference: null })
      }
    }
  }
  // In an order that does not depend on which price was entered last: the
  // ones closest to the dish's own price first, then by name.
  const inOrder = [...columns.values()].sort((a, b) => {
    if ((a.usualDifference === null) !== (b.usualDifference === null)) return a.usualDifference === null ? 1 : -1
    const byDifference = a.usualDifference === null ? 0 : new Decimal(a.usualDifference).cmp(b.usualDifference!)
    return byDifference || (a.channel ?? '').localeCompare(b.channel ?? '') || (a.store ?? '').localeCompare(b.store ?? '')
  })
  return { columns: inOrder, rows }
}
