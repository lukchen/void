import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { calculateDishCost, DishCostError } from '../src/blocks/dish-cost.js'
import { registerStandardUnitConversions } from '../src/blocks/unit-conversion.js'
import { Catalog } from '../src/catalog/service.js'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerTriggerEntityType } from '../src/catalog/trigger-entities.js'
import { registerViewEntityType } from '../src/catalog/view-entities.js'
import { db, pool } from '../src/db/client.js'
import { dishes, ingredients, quotes, recipeLines, recipes, suppliers } from '../src/db/schema.js'
import { getNeededAttention } from '../src/overview/service.js'
import { checkConditionTrigger } from '../src/triggers/service.js'
import { executeView } from '../src/views/service.js'
import { Writer } from '../src/writer/service.js'

afterAll(async () => {
  await pool.end()
})

// 15 eggs at $0.10 each plus 300 g of spice at $0.0005/g = $1.65 a pot, $0.11 an egg.
async function buildTeaEggs() {
  const tenantId = randomUUID()
  await registerStandardUnitConversions(db, tenantId)
  const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Local' }).returning()
  const [egg] = await db.insert(ingredients).values({ tenantId, nameZh: '鸡蛋', baseUnit: 'each' }).returning()
  const [spice] = await db.insert(ingredients).values({ tenantId, nameZh: '香料', baseUnit: 'g' }).returning()
  const quotedAt = new Date('2026-12-01T00:00:00Z')
  await db.insert(quotes).values([
    { tenantId, ingredientId: egg!.id, supplierId: supplier!.id, pricePerUnit: '0.10', unit: 'each', preferred: true, quotedAt },
    { tenantId, ingredientId: spice!.id, supplierId: supplier!.id, pricePerUnit: '0.0005', unit: 'g', preferred: true, quotedAt },
  ])
  const [pot] = await db.insert(recipes).values({ tenantId, nameZh: '茶叶蛋（一锅15个）', yieldQty: '15', yieldUnit: 'each' }).returning()
  await db.insert(recipeLines).values([
    { tenantId, recipeId: pot!.id, ingredientId: egg!.id, quantity: '15', unit: 'each' },
    { tenantId, recipeId: pot!.id, ingredientId: spice!.id, quantity: '300', unit: 'g' },
  ])
  const [dish] = await db.insert(dishes).values({ tenantId, nameZh: '茶叶蛋', recipeId: pot!.id, price: '2.00' }).returning()
  return { tenantId, dish: dish!, pot: pot!, egg: egg! }
}

describe('item 3.29 — a dish costs one sale, not the batch', () => {
  test('one tea egg costs 1/15 of the pot', async () => {
    const { tenantId, dish } = await buildTeaEggs()
    const cost = await calculateDishCost(db, tenantId, dish.id)
    expect(cost.totalCost).toBe('0.11')
    expect(cost.portion).toEqual({ quantity: '1', unit: 'each' })
  })

  test('a dish can use another amount, in another unit', async () => {
    const { tenantId, pot } = await buildTeaEggs()
    const [dozen] = await db
      .insert(dishes)
      .values({ tenantId, nameZh: '茶叶蛋一打', recipeId: pot.id, recipeQuantity: '1', recipeUnit: 'dozen' })
      .returning()
    expect((await calculateDishCost(db, tenantId, dozen!.id)).totalCost).toBe('1.32')
  })

  test('a dish whose recipe yields one serving is unchanged', async () => {
    const { tenantId, egg } = await buildTeaEggs()
    const [recipe] = await db.insert(recipes).values({ tenantId, nameZh: '煎蛋', yieldQty: '1', yieldUnit: 'serving' }).returning()
    await db.insert(recipeLines).values({ tenantId, recipeId: recipe!.id, ingredientId: egg.id, quantity: '2', unit: 'each' })
    const [dish] = await db.insert(dishes).values({ tenantId, nameZh: '煎蛋', recipeId: recipe!.id }).returning()
    expect((await calculateDishCost(db, tenantId, dish!.id)).totalCost).toBe('0.2')
  })

  test('zero or negative portions are refused', async () => {
    const { tenantId, pot } = await buildTeaEggs()
    await expect(db.insert(dishes).values({ tenantId, nameZh: 'x', recipeId: pot.id, recipeQuantity: '0' })).rejects.toMatchObject({
      constraint: 'dishes_recipe_quantity_positive',
    })
  })

  test('a view and a trigger over the dish see the same number, and the overview has nothing to flag', async () => {
    const { tenantId, dish } = await buildTeaEggs()
    const catalog = new Catalog(db, tenantId)
    await registerCoreEntityTypes(catalog)
    await registerViewEntityType(catalog)
    await registerTriggerEntityType(catalog)
    const writer = new Writer(db, tenantId, catalog)
    await writer.propose({
      entityTypeKey: 'view',
      operation: 'create',
      patch: {
        key: 'menu',
        entity_type_key: 'dish',
        fields: ['name_zh'],
        calculations: [
          { block_type: 'calculation', block_key: 'dish_cost', output_key: 'cost', result_field: 'totalCost', row_field: 'id', row_param: 'dishId' },
        ],
      },
      proposedBy: 'ai',
    })
    expect(await executeView(db, tenantId, 'menu')).toEqual([{ name_zh: '茶叶蛋', cost: '0.11' }])

    const trigger = (key: string, threshold: string) =>
      writer.propose({
        entityTypeKey: 'trigger',
        operation: 'create',
        patch: {
          key,
          kind: 'condition',
          schedule: '0 * * * *',
          condition: { block_key: 'dish_cost', params: { dishId: dish.id }, result_field: 'totalCost', operator: 'gt', threshold },
        },
        proposedBy: 'ai',
      })
    await trigger('over_a_dollar', '1.00')
    await trigger('over_a_dime', '0.10')
    expect(await checkConditionTrigger(db, tenantId, 'over_a_dollar')).toBe(false)
    expect(await checkConditionTrigger(db, tenantId, 'over_a_dime')).toBe(true)

    expect((await getNeededAttention(db, tenantId)).dishCosts.filter((d) => !d.complete)).toEqual([])
  })

  test('an unknown dish is a clear error', async () => {
    await expect(calculateDishCost(db, randomUUID(), randomUUID())).rejects.toThrow(DishCostError)
  })
})
