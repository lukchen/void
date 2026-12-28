import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { db, pool } from '../src/db/client.js'
import { businesses, stores } from '../src/db/business-schema.js'
import {
  channels,
  dishes,
  ingredients,
  orderLines,
  orders,
  quotes,
  recipeLines,
  recipes,
  suppliers,
} from '../src/db/core-schema.js'
import { changeRecords } from '../src/db/writer-schema.js'
import { getDataSummary, getNeededAttention, getSystemStatus } from '../src/overview/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  await db.insert(businesses).values({ id: tenantId, name: 'Test Co', timezone: 'America/New_York' })
  return tenantId
}

describe('overview/service — getNeededAttention', () => {
  test('flags a dish whose cost cannot be computed without flagging a fully-quoted one', async () => {
    const tenantId = await setUpTenant()
    const [ingredientA] = await db.insert(ingredients).values({ tenantId, nameEn: 'quoted', baseUnit: 'g' }).returning()
    const [ingredientB] = await db.insert(ingredients).values({ tenantId, nameEn: 'unquoted', baseUnit: 'g' }).returning()
    if (!ingredientA || !ingredientB) throw new Error('insert failed')
    const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Supplier Co' }).returning()
    if (!supplier) throw new Error('insert failed')
    await db
      .insert(quotes)
      .values({ tenantId, ingredientId: ingredientA.id, supplierId: supplier.id, pricePerUnit: '1.00', unit: 'g', preferred: true, quotedAt: new Date() })

    const [healthyRecipe] = await db
      .insert(recipes)
      .values({ tenantId, nameEn: 'healthy', yieldQty: '1', yieldUnit: 'serving' })
      .returning()
    const [brokenRecipe] = await db
      .insert(recipes)
      .values({ tenantId, nameEn: 'broken', yieldQty: '1', yieldUnit: 'serving' })
      .returning()
    if (!healthyRecipe || !brokenRecipe) throw new Error('insert failed')
    await db.insert(recipeLines).values({ tenantId, recipeId: healthyRecipe.id, ingredientId: ingredientA.id, quantity: '10', unit: 'g' })
    await db.insert(recipeLines).values({ tenantId, recipeId: brokenRecipe.id, ingredientId: ingredientB.id, quantity: '10', unit: 'g' })

    const [healthyDish] = await db
      .insert(dishes)
      .values({ tenantId, nameEn: 'healthy dish', recipeId: healthyRecipe.id })
      .returning()
    const [brokenDish] = await db
      .insert(dishes)
      .values({ tenantId, nameEn: 'broken dish', recipeId: brokenRecipe.id })
      .returning()
    if (!healthyDish || !brokenDish) throw new Error('insert failed')

    const result = await getNeededAttention(db, tenantId)

    const incomplete = result.dishCosts.filter((dish) => !dish.complete)
    expect(incomplete).toHaveLength(1)
    expect(incomplete[0]?.id).toBe(brokenDish.id)
    expect(incomplete[0]?.missing).toEqual([{ kind: 'quote', entityTypeKey: 'ingredient', id: ingredientB.id, name: 'unquoted' }])
    expect(result.dishCosts.find((dish) => dish.id === healthyDish.id)).toMatchObject({ complete: true })
  })

  test('groups a missing quote as one gap shared by every dish that needs it, counts pending changes and unmatched order lines', async () => {
    const tenantId = await setUpTenant()
    const [withQuote] = await db.insert(ingredients).values({ tenantId, nameEn: 'has quote', baseUnit: 'g' }).returning()
    const [withoutQuote] = await db.insert(ingredients).values({ tenantId, nameEn: 'no quote', baseUnit: 'g' }).returning()
    if (!withQuote || !withoutQuote) throw new Error('insert failed')
    const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Supplier Co' }).returning()
    if (!supplier) throw new Error('insert failed')
    await db
      .insert(quotes)
      .values({ tenantId, ingredientId: withQuote.id, supplierId: supplier.id, pricePerUnit: '1.00', unit: 'g', preferred: true, quotedAt: new Date() })
    // A non-preferred quote should NOT count as "has a preferred quote".
    await db
      .insert(quotes)
      .values({ tenantId, ingredientId: withoutQuote.id, supplierId: supplier.id, pricePerUnit: '2.00', unit: 'g', preferred: false, quotedAt: new Date() })

    // Two dishes, both needing the unquoted ingredient: one gap, affecting
    // both — not a repeat of the same cause for each dish (item 3.43).
    const [recipeA] = await db.insert(recipes).values({ tenantId, nameEn: 'recipe A', yieldQty: '1', yieldUnit: 'serving' }).returning()
    const [recipeB] = await db.insert(recipes).values({ tenantId, nameEn: 'recipe B', yieldQty: '1', yieldUnit: 'serving' }).returning()
    if (!recipeA || !recipeB) throw new Error('insert failed')
    await db.insert(recipeLines).values({ tenantId, recipeId: recipeA.id, ingredientId: withoutQuote.id, quantity: '10', unit: 'g' })
    await db.insert(recipeLines).values({ tenantId, recipeId: recipeB.id, ingredientId: withoutQuote.id, quantity: '5', unit: 'g' })
    const [dishA] = await db.insert(dishes).values({ tenantId, nameEn: 'dish A', recipeId: recipeA.id }).returning()
    const [dishB] = await db.insert(dishes).values({ tenantId, nameEn: 'dish B', recipeId: recipeB.id }).returning()
    if (!dishA || !dishB) throw new Error('insert failed')

    await db.insert(changeRecords).values({
      tenantId,
      entityTypeKey: 'ingredient',
      rowId: withQuote.id,
      operation: 'update',
      patch: {},
      riskTier: 'confirm',
      status: 'pending',
      proposedBy: 'test',
    })

    const [store] = await db.insert(stores).values({ tenantId, name: 'Main', timezone: 'America/New_York' }).returning()
    const [channel] = await db.insert(channels).values({ tenantId, key: 'pickup', nameEn: 'pickup' }).returning()
    if (!store || !channel) throw new Error('insert failed')
    const [order] = await db.insert(orders).values({ tenantId, storeId: store.id, channelId: channel.id, orderedAt: new Date() }).returning()
    if (!order) throw new Error('insert failed')
    await db.insert(orderLines).values({ tenantId, orderId: order.id, dishId: null, quantity: '1', unitPrice: '5.00', lineTotal: '5.00' })

    const result = await getNeededAttention(db, tenantId)

    expect(result.gaps).toHaveLength(1)
    expect(result.gaps[0]).toMatchObject({ kind: 'quote', id: withoutQuote.id, name: 'no quote' })
    expect(result.gaps[0]?.affectedDishIds.sort()).toEqual([dishA.id, dishB.id].sort())
    expect(result.pendingChanges).toBe(1)
    expect(result.unmatchedOrderLines).toBe(1)
  })

  test('does not list a quote gap the AI already proposed, pending the owner\'s OK', async () => {
    const tenantId = await setUpTenant()
    const [ingredient] = await db.insert(ingredients).values({ tenantId, nameEn: 'awaiting confirmation', baseUnit: 'g' }).returning()
    if (!ingredient) throw new Error('insert failed')
    const [recipe] = await db.insert(recipes).values({ tenantId, nameEn: 'recipe', yieldQty: '1', yieldUnit: 'serving' }).returning()
    if (!recipe) throw new Error('insert failed')
    await db.insert(recipeLines).values({ tenantId, recipeId: recipe.id, ingredientId: ingredient.id, quantity: '10', unit: 'g' })
    const [dish] = await db.insert(dishes).values({ tenantId, nameEn: 'dish', recipeId: recipe.id }).returning()
    if (!dish) throw new Error('insert failed')

    // The AI's own estimate, still pending — not yet a real row in `quotes`.
    await db.insert(changeRecords).values({
      tenantId,
      entityTypeKey: 'quote',
      rowId: randomUUID(),
      operation: 'create',
      patch: { ingredient_id: ingredient.id, price_per_unit: '1.00', unit: 'g' },
      riskTier: 'confirm',
      status: 'pending',
      proposedBy: 'test',
    })

    const result = await getNeededAttention(db, tenantId)

    // The dish's own accuracy is still honestly incomplete — the price
    // just isn't real yet — but it is not also listed as a gap to fix:
    // the owner already has it in "needs your OK".
    expect(result.dishCosts.find((d) => d.id === dish.id)).toMatchObject({ complete: false })
    expect(result.gaps).toEqual([])
  })

  test('groups every dish with no recipe at all into one gap, not one per dish', async () => {
    const tenantId = await setUpTenant()
    const [dishA] = await db.insert(dishes).values({ tenantId, nameEn: 'new dish A' }).returning()
    const [dishB] = await db.insert(dishes).values({ tenantId, nameEn: 'new dish B' }).returning()
    if (!dishA || !dishB) throw new Error('insert failed')

    const result = await getNeededAttention(db, tenantId)

    expect(result.gaps).toEqual([{ kind: 'no_recipe', affectedDishIds: expect.arrayContaining([dishA.id, dishB.id]) }])
    expect(result.gaps[0]?.affectedDishIds).toHaveLength(2)
    for (const dish of result.dishCosts) {
      if (dish.id === dishA.id || dish.id === dishB.id) expect(dish.missing).toEqual([{ kind: 'recipe', entityTypeKey: 'dish', id: dish.id, name: dish.id === dishA.id ? 'new dish A' : 'new dish B' }])
    }
  })
})

describe('overview/service — getDataSummary', () => {
  test('counts rows and falls back to createdAt, then prefers a later applied change', async () => {
    const tenantId = await setUpTenant()
    const [ingredient] = await db.insert(ingredients).values({ tenantId, nameEn: 'carrot', baseUnit: 'g' }).returning()
    if (!ingredient) throw new Error('insert failed')

    const beforeChange = await getDataSummary(db, tenantId)
    const ingredientRow = beforeChange.find((row) => row.entityTypeKey === 'ingredient')
    expect(ingredientRow?.count).toBe(1)
    expect(ingredientRow?.lastUpdated).not.toBeNull()

    const laterApplied = new Date(Date.now() + 60_000)
    await db.insert(changeRecords).values({
      tenantId,
      entityTypeKey: 'ingredient',
      rowId: ingredient.id,
      operation: 'update',
      patch: {},
      riskTier: 'auto',
      status: 'approved',
      proposedBy: 'test',
      appliedAt: laterApplied,
    })

    const afterChange = await getDataSummary(db, tenantId)
    const updatedRow = afterChange.find((row) => row.entityTypeKey === 'ingredient')
    expect(new Date(updatedRow!.lastUpdated!).getTime()).toBe(laterApplied.getTime())
  })
})

describe('overview/service — getSystemStatus', () => {
  test('reports an honest snapshot in a test process with no trigger worker or SSE listener running', async () => {
    const tenantId = await setUpTenant()

    const status = await getSystemStatus(db, tenantId)
    expect(status.database).toBe(true)
    // Neither the trigger worker nor the SSE listener is started by this
    // test process — an honest "not running" is the correct answer here,
    // not a hardcoded `true`.
    expect(status.jobWorker).toBe(false)
    expect(status.liveConnection).toBe(false)
    expect(status.lastFileReceivedAt).toBeNull()
  })
})
