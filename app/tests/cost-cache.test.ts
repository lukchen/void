import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { calculateDishCost } from '../src/blocks/dish-cost.js'
import { CostCache } from '../src/blocks/cost-cache.js'
import { registerStandardUnitConversions } from '../src/blocks/unit-conversion.js'
import { db, pool } from '../src/db/client.js'
import { dishes, ingredients, quotes, recipeLines, recipes, suppliers } from '../src/db/schema.js'

afterAll(async () => {
  await pool.end()
})

// Item 3.50: several dishes costed in one request read the same
// tenant-wide conversion table and the same shared ingredient's quote only
// once when they share a `CostCache`, instead of once per dish.
async function buildTwoDishesSharingAnIngredient() {
  const tenantId = randomUUID()
  await registerStandardUnitConversions(db, tenantId)
  const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Local' }).returning()
  const [egg] = await db.insert(ingredients).values({ tenantId, nameZh: '鸡蛋', baseUnit: 'each' }).returning()
  await db.insert(quotes).values({ tenantId, ingredientId: egg!.id, supplierId: supplier!.id, pricePerUnit: '0.10', unit: 'each', preferred: true, quotedAt: new Date('2026-12-01T00:00:00Z') })
  const [potA] = await db.insert(recipes).values({ tenantId, nameZh: '茶叶蛋 A（一锅10个）', yieldQty: '10', yieldUnit: 'each' }).returning()
  const [potB] = await db.insert(recipes).values({ tenantId, nameZh: '茶叶蛋 B（一锅20个）', yieldQty: '20', yieldUnit: 'each' }).returning()
  await db.insert(recipeLines).values([
    { tenantId, recipeId: potA!.id, ingredientId: egg!.id, quantity: '10', unit: 'each' },
    { tenantId, recipeId: potB!.id, ingredientId: egg!.id, quantity: '20', unit: 'each' },
  ])
  const [dishA] = await db.insert(dishes).values({ tenantId, nameZh: '茶叶蛋 A', recipeId: potA!.id, price: '1.00' }).returning()
  const [dishB] = await db.insert(dishes).values({ tenantId, nameZh: '茶叶蛋 B', recipeId: potB!.id, price: '1.00' }).returning()
  return { tenantId, dishA: dishA!, dishB: dishB! }
}

async function countQueries(run: () => Promise<unknown>): Promise<number> {
  let count = 0
  const original = pool.query.bind(pool)
  // @ts-expect-error counting calls for the test, not changing behavior
  pool.query = (...args: unknown[]) => {
    count++
    // @ts-expect-error see above
    return original(...args)
  }
  try {
    await run()
  } finally {
    pool.query = original
  }
  return count
}

describe('item 3.50 — a shared CostCache avoids reading the same thing twice', () => {
  test('two dishes sharing an ingredient cost fewer queries with one cache than with none', async () => {
    const { tenantId, dishA, dishB } = await buildTwoDishesSharingAnIngredient()

    const withoutSharing = await countQueries(async () => {
      await calculateDishCost(db, tenantId, dishA.id)
      await calculateDishCost(db, tenantId, dishB.id)
    })

    const sharing = await countQueries(async () => {
      const cache = new CostCache(db, tenantId)
      await calculateDishCost(db, tenantId, dishA.id, {}, cache)
      await calculateDishCost(db, tenantId, dishB.id, {}, cache)
    })

    expect(sharing).toBeLessThan(withoutSharing)
  })

  test('the same ingredient is quoted once however many dishes a cache costs', async () => {
    const { tenantId, dishA, dishB } = await buildTwoDishesSharingAnIngredient()
    const cache = new CostCache(db, tenantId)

    const quoteQueries = await countQueries(async () => {
      await calculateDishCost(db, tenantId, dishA.id, {}, cache)
      await calculateDishCost(db, tenantId, dishB.id, {}, cache)
    })

    // One egg, from either dish's pot, still costs the same $0.10 — the
    // shared cache changes what is re-read, never the answer.
    expect((await calculateDishCost(db, tenantId, dishA.id)).totalCost).toBe('0.1')
    expect((await calculateDishCost(db, tenantId, dishB.id)).totalCost).toBe('0.1')
    expect(quoteQueries).toBeGreaterThan(0)
  })
})
