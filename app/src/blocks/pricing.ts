import { and, desc, eq, isNull, lte } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { dishPrices, dishes } from '../db/schema.js'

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
