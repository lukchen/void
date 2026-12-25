import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { resolveDishPrice } from '../src/blocks/pricing.js'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { businesses, stores } from '../src/db/business-schema.js'
import { channels, dishPrices, dishes, orderLines, orders, recipes } from '../src/db/core-schema.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'

async function makeStore(tenantId: string): Promise<string> {
  await db.insert(businesses).values({ id: tenantId, name: 'Test Co', timezone: 'America/New_York' })
  const [store] = await db.insert(stores).values({ tenantId, name: 'Test Store', timezone: 'America/New_York' }).returning()
  if (!store) throw new Error('store insert failed')
  return store.id
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerCoreEntityTypes(catalog)
  const ctx: ToolContext = { db, pool, tenantId, catalog }
  return { tenantId, ctx }
}

async function makeDishAndChannels(tenantId: string) {
  const [recipe] = await db
    .insert(recipes)
    .values({ tenantId, nameZh: '测试菜', nameEn: 'test dish recipe', yieldQty: '1', yieldUnit: 'serving' })
    .returning()
  if (!recipe) throw new Error('recipe insert failed')
  const [dish] = await db
    .insert(dishes)
    .values({ tenantId, nameZh: '测试菜', nameEn: 'test dish', recipeId: recipe.id, price: '10.00' })
    .returning()
  if (!dish) throw new Error('dish insert failed')
  const [pickup, uberEats] = await db
    .insert(channels)
    .values([
      { tenantId, key: 'pickup', nameEn: 'pickup' },
      { tenantId, key: 'uber_eats', nameEn: 'Uber Eats' },
    ])
    .returning()
  if (!pickup || !uberEats) throw new Error('channel insert failed')
  return { dish, pickup, uberEats }
}

describe('item 3.7 — order lines and per-channel prices', () => {
  test('one dish has different prices for pickup and Uber Eats', async () => {
    const { tenantId } = await setUpTenant()
    const { dish, pickup, uberEats } = await makeDishAndChannels(tenantId)

    await db.insert(dishPrices).values([
      { tenantId, dishId: dish.id, channelId: pickup.id, price: '10.00', effectiveAt: new Date('2026-01-01') },
      { tenantId, dishId: dish.id, channelId: uberEats.id, price: '13.50', effectiveAt: new Date('2026-01-01') },
    ])

    const pickupPrice = await resolveDishPrice(db, tenantId, dish.id, pickup.id)
    const uberPrice = await resolveDishPrice(db, tenantId, dish.id, uberEats.id)

    expect(pickupPrice.price).toBe('10.00')
    expect(uberPrice.price).toBe('13.50')
    expect(pickupPrice.source).toBe('channel')
  })

  test('lookup order: store+channel beats channel-wide beats the dish base price', async () => {
    const { tenantId } = await setUpTenant()
    const { dish, pickup } = await makeDishAndChannels(tenantId)

    // No dish_prices row at all yet: falls back to dishes.price.
    const base = await resolveDishPrice(db, tenantId, dish.id, pickup.id)
    expect(base).toEqual({ price: '10.00', source: 'dish_base' })

    const [channelWide] = await db
      .insert(dishPrices)
      .values({ tenantId, dishId: dish.id, channelId: pickup.id, price: '11.00', effectiveAt: new Date('2026-01-01') })
      .returning()
    const channelLevel = await resolveDishPrice(db, tenantId, dish.id, pickup.id)
    expect(channelLevel).toEqual({ price: '11.00', source: 'channel', dishPriceId: channelWide!.id })

    const storeId = await makeStore(tenantId)
    const [storeSpecific] = await db
      .insert(dishPrices)
      .values({ tenantId, dishId: dish.id, channelId: pickup.id, storeId, price: '12.00', effectiveAt: new Date('2026-01-01') })
      .returning()
    const storeLevel = await resolveDishPrice(db, tenantId, dish.id, pickup.id, storeId)
    expect(storeLevel).toEqual({ price: '12.00', source: 'store_channel', dishPriceId: storeSpecific!.id })
    // A different store still falls back to the channel-wide price.
    expect(await resolveDishPrice(db, tenantId, dish.id, pickup.id, randomUUID())).toEqual({
      price: '11.00',
      source: 'channel',
      dishPriceId: channelWide!.id,
    })
  })

  test('changing a dish_price is confirm-tier', async () => {
    const { tenantId, ctx } = await setUpTenant()
    const { dish, pickup } = await makeDishAndChannels(tenantId)

    const result = (await executeTool(ctx, 'create_dish_price', {
      dish_id: dish.id,
      channel_id: pickup.id,
      price: '9.99',
      effective_at: new Date().toISOString(),
    })) as { status: string }
    expect(result.status).toBe('pending')
  })

  test('an order with two lines freezes the prices actually charged; a later menu-price change does not alter it', async () => {
    const { tenantId, ctx } = await setUpTenant()
    const { dish, pickup } = await makeDishAndChannels(tenantId)

    const order = (await executeTool(ctx, 'create_order', {
      channel_id: pickup.id,
      ordered_at: new Date().toISOString(),
    })) as { rowId: string }

    await executeTool(ctx, 'create_order_line', {
      order_id: order.rowId,
      dish_id: dish.id,
      quantity: '2',
      unit_price: '10.00',
      line_total: '20.00',
    })
    await executeTool(ctx, 'create_order_line', {
      order_id: order.rowId,
      raw_text: 'Mystery combo #4',
      modifier_text: 'extra spicy, no cilantro',
      quantity: '1',
      unit_price: '8.50',
      line_total: '8.50',
    })

    const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, order.rowId))
    expect(lines).toHaveLength(2)
    const matched = lines.find((l) => l.dishId === dish.id)
    const unmatched = lines.find((l) => l.dishId === null)
    expect(matched?.unitPrice).toBe('10.00')
    expect(unmatched?.rawText).toBe('Mystery combo #4')
    expect(unmatched?.modifierText).toBe('extra spicy, no cilantro')

    // Change the menu price afterwards.
    await db.update(dishes).set({ price: '99.00' }).where(eq(dishes.id, dish.id))

    const linesAfter = await db.select().from(orderLines).where(eq(orderLines.orderId, order.rowId))
    expect(linesAfter.find((l) => l.dishId === dish.id)?.unitPrice).toBe('10.00')
  })

  test('importing the same platform order twice yields one order', async () => {
    const { tenantId, ctx } = await setUpTenant()
    const { pickup } = await makeDishAndChannels(tenantId)
    const storeId = await makeStore(tenantId)

    const first = (await executeTool(ctx, 'create_order', {
      channel_id: pickup.id,
      store_id: storeId,
      platform_order_id: 'PLATFORM-0001',
      ordered_at: new Date().toISOString(),
    })) as { status: string }
    expect(first.status).toBe('approved')

    await expect(
      executeTool(ctx, 'create_order', {
        channel_id: pickup.id,
        store_id: storeId,
        platform_order_id: 'PLATFORM-0001',
        ordered_at: new Date().toISOString(),
      }),
    ).rejects.toThrow()

    const matching = await db.select().from(orders).where(eq(orders.tenantId, tenantId))
    expect(matching).toHaveLength(1)
  })
})
