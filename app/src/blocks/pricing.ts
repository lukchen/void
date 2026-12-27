import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { dishPrices, dishes, optionPrices } from '../db/schema.js'
import { loadEntityNames } from '../entities/names.js'
import { composeDish, type DishChoice, type SelectedOption } from './dish-choices.js'
import type { MissingCostInput } from './missing.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class PricingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PricingError'
  }
}

export interface ResolvedPrice {
  price: string
  // Which row actually won: a specific dish_prices row (store+channel or
  // channel-wide), or the dish's own base price when no dish_prices row
  // applies yet.
  source: 'store_channel' | 'channel' | 'dish_base'
  dishPriceId?: string
}

// Item 3.7's lookup order: a store-and-channel-specific price beats a
// channel-wide one, which beats the dish's own base price
// (`dishes.price`, item 1.5) — the one that was there before per-channel
// pricing existed. `asOf` lets a past order's line be re-explained
// against the price history without ever needing it for the line's own
// frozen `unit_price` (rule 6 — this is for display/audit, never for
// recomputing what was actually charged).
export async function resolveDishPrice(
  db: Database,
  tenantId: string,
  dishId: string,
  channelId: string,
  storeId?: string | null,
  asOf: Date = new Date(),
): Promise<ResolvedPrice> {
  if (storeId) {
    const storeChannelPrice = await latestDishPrice(db, tenantId, dishId, channelId, storeId, asOf)
    if (storeChannelPrice) return { price: storeChannelPrice.price, source: 'store_channel', dishPriceId: storeChannelPrice.id }
  }

  const channelPrice = await latestDishPrice(db, tenantId, dishId, channelId, null, asOf)
  if (channelPrice) return { price: channelPrice.price, source: 'channel', dishPriceId: channelPrice.id }

  const [dish] = await db.select({ price: dishes.price }).from(dishes).where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, dishId)))
  if (!dish) throw new PricingError(`no dish ${dishId}`)
  if (dish.price == null) throw new PricingError(`dish ${dishId} has no price set anywhere (no dish_prices row, and no base price)`)
  return { price: dish.price, source: 'dish_base' }
}

async function latestDishPrice(
  db: Database,
  tenantId: string,
  dishId: string,
  channelId: string,
  storeId: string | null,
  asOf: Date,
) {
  const [row] = await db
    .select({ id: dishPrices.id, price: dishPrices.price })
    .from(dishPrices)
    .where(
      and(
        eq(dishPrices.tenantId, tenantId),
        eq(dishPrices.dishId, dishId),
        eq(dishPrices.channelId, channelId),
        storeId ? eq(dishPrices.storeId, storeId) : isNull(dishPrices.storeId),
        lte(dishPrices.effectiveAt, asOf),
      ),
    )
    .orderBy(desc(dishPrices.effectiveAt))
    .limit(1)
  return row ?? null
}

export interface PricePlace {
  // Left out: the price where a channel has none of its own.
  channelId?: string | null
  storeId?: string | null
  asOf?: Date
}

// What an option adds to the price: the channel's own price before the one
// for every channel, and within that the store's before every store's —
// the same order as a dish's. Null: none entered.
export async function resolveOptionPrice(db: Database, tenantId: string, optionId: string, { channelId, storeId, asOf = new Date() }: PricePlace = {}): Promise<string | null> {
  const [row] = await db
    .select({ price: optionPrices.price })
    .from(optionPrices)
    .where(
      and(
        eq(optionPrices.tenantId, tenantId),
        eq(optionPrices.optionId, optionId),
        channelId ? or(eq(optionPrices.channelId, channelId), isNull(optionPrices.channelId)) : isNull(optionPrices.channelId),
        storeId ? or(eq(optionPrices.storeId, storeId), isNull(optionPrices.storeId)) : isNull(optionPrices.storeId),
        lte(optionPrices.effectiveAt, asOf),
      ),
    )
    .orderBy(sql`${optionPrices.channelId} is null`, sql`${optionPrices.storeId} is null`, desc(optionPrices.effectiveAt), desc(optionPrices.createdAt))
    .limit(1)
  return row?.price ?? null
}

// No price entered means free only for what naturally is: the default, or
// an option that puts nothing in (spice level, no cilantro). Anything else
// is a price nobody has entered yet.
export async function optionPriceOrFree(db: Database, tenantId: string, option: Pick<SelectedOption, 'optionId' | 'isDefault' | 'addsSomething'>, place: PricePlace): Promise<string | null> {
  return (await resolveOptionPrice(db, tenantId, option.optionId, place)) ?? (option.isDefault || !option.addsSomething ? '0' : null)
}

export interface DishPriceResult {
  complete: boolean
  // Null while a price is missing: never a sum that is too low.
  totalPrice: string | null
  dishPrice: string | null
  options: Array<SelectedOption & { unitPrice: string | null }>
  missing: MissingCostInput[]
}

// Item 3.37: what one sale of a dish sells at for a given choice: its own
// price (a combo's too) plus that of every option in it.
export async function calculateDishPrice(db: Database, tenantId: string, dishId: string, { choices, ...place }: PricePlace & { choices?: DishChoice[] } = {}): Promise<DishPriceResult> {
  const composition = await composeDish(db, tenantId, dishId, { choices })
  const missing: MissingCostInput[] = composition.missing.filter((item) => item.kind === 'choice')
  const dishPrice = await dishPriceOrNull(db, tenantId, dishId, place)
  if (dishPrice === null) {
    const name = (await loadEntityNames(db, tenantId, 'dish', [dishId])).get(dishId)?.label || dishId
    missing.push({ kind: 'dish_price', entityTypeKey: 'dish', id: dishId, name })
  }
  const options: DishPriceResult['options'] = []
  let total = new Decimal(dishPrice ?? 0)
  for (const option of composition.selected) {
    const unitPrice = await optionPriceOrFree(db, tenantId, option, place)
    options.push({ ...option, unitPrice })
    if (unitPrice === null) missing.push({ kind: 'option_price', entityTypeKey: 'option', id: option.optionId, name: option.name })
    else total = total.plus(new Decimal(unitPrice).times(option.quantity))
  }
  const complete = missing.length === 0
  return { complete, totalPrice: complete ? total.toString() : null, dishPrice, options, missing }
}

async function dishPriceOrNull(db: Database, tenantId: string, dishId: string, { channelId, storeId, asOf }: PricePlace): Promise<string | null> {
  if (channelId) {
    try {
      return (await resolveDishPrice(db, tenantId, dishId, channelId, storeId, asOf)).price
    } catch (error) {
      if (error instanceof PricingError) return null
      throw error
    }
  }
  const [dish] = await db.select({ price: dishes.price }).from(dishes).where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, dishId)))
  return dish?.price ?? null
}
