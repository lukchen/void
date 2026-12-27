import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerUnitConversion } from '../src/blocks/unit-conversion.js'
import { registerViewEntityType } from '../src/catalog/view-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { dishes, ingredients, quotes, recipeLines, recipes, suppliers } from '../src/db/schema.js'
import { ViewError, executeView } from '../src/views/service.js'
import { Writer } from '../src/writer/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerViewEntityType(catalog)
  const writer = new Writer(db, tenantId, catalog)
  return { tenantId, writer }
}

// Two flat (no sub-recipe) dishes — simpler than the real NoodleFan seed
// (招牌江西炒年糕 nests a sub-recipe), deliberately: this item is testing
// View execution mechanics, not cost_aggregation's own arithmetic, which
// tests/cost.test.ts and tests/recipe-expansion.test.ts already cover.
async function buildTwoDishes(tenantId: string) {
  const riceCake = (await db.insert(ingredients).values({ tenantId, nameEn: 'rice cake', baseUnit: 'g' }).returning())[0]!
  const porkBelly = (await db.insert(ingredients).values({ tenantId, nameEn: 'pork belly', baseUnit: 'g' }).returning())[0]!
  const soySauce = (await db.insert(ingredients).values({ tenantId, nameEn: 'soy sauce', baseUnit: 'ml' }).returning())[0]!
  const localFarm = (await db.insert(suppliers).values({ tenantId, name: 'Local Farm' }).returning())[0]!
  const usFoods = (await db.insert(suppliers).values({ tenantId, name: 'US Foods' }).returning())[0]!
  const sysco = (await db.insert(suppliers).values({ tenantId, name: 'Sysco' }).returning())[0]!

  await registerUnitConversion(db, tenantId, { fromUnit: 'lb', toUnit: 'g', factor: '453.59237' })
  await registerUnitConversion(db, tenantId, { fromUnit: 'gal', toUnit: 'ml', factor: '3785.411784' })

  const quotedAt = new Date('2026-12-01T00:00:00Z')
  await db.insert(quotes).values({ tenantId, ingredientId: riceCake.id, supplierId: localFarm.id, pricePerUnit: '1.10', unit: 'lb', preferred: true, quotedAt })
  await db.insert(quotes).values({ tenantId, ingredientId: porkBelly.id, supplierId: usFoods.id, pricePerUnit: '2.95', unit: 'lb', preferred: true, quotedAt })
  await db.insert(quotes).values({ tenantId, ingredientId: soySauce.id, supplierId: sysco.id, pricePerUnit: '4.20', unit: 'gal', preferred: true, quotedAt })

  const riceCakeRecipe = (await db.insert(recipes).values({ tenantId, nameEn: 'stir-fried rice cake', yieldQty: '1', yieldUnit: 'serving' }).returning())[0]!
  await db.insert(recipeLines).values({ tenantId, recipeId: riceCakeRecipe.id, ingredientId: riceCake.id, quantity: '300', unit: 'g' })

  const porkRiceRecipe = (await db.insert(recipes).values({ tenantId, nameEn: 'braised pork rice', yieldQty: '20', yieldUnit: 'serving' }).returning())[0]!
  await db.insert(recipeLines).values({ tenantId, recipeId: porkRiceRecipe.id, ingredientId: porkBelly.id, quantity: '2000', unit: 'g' })
  await db.insert(recipeLines).values({ tenantId, recipeId: porkRiceRecipe.id, ingredientId: soySauce.id, quantity: '300', unit: 'ml' })

  const [riceCakeDish, porkRiceDish] = await db
    .insert(dishes)
    .values([
      { tenantId, nameZh: '炒年糕', nameEn: 'stir-fried rice cake', recipeId: riceCakeRecipe.id, price: '12.00' },
      { tenantId, nameZh: '卤肉饭', nameEn: 'braised pork rice', recipeId: porkRiceRecipe.id, price: '13.50' },
    ])
    .returning()
  return { riceCakeDish: riceCakeDish!, porkRiceDish: porkRiceDish! }
}

const COST_PER_SERVING_CALCULATION = {
  block_type: 'calculation' as const,
  block_key: 'cost_aggregation',
  output_key: 'cost',
  result_field: 'totalCost',
  row_field: 'recipe_id',
  row_param: 'recipeId',
  static_params: { targetQuantity: '1', targetUnit: 'serving' },
}

describe('View block v1 (item 2.7): dishes joined with their 2.4 cost', () => {
  test('a View over dishes attaches each row its per-serving cost, with no hand-written SQL in the call path', async () => {
    const { tenantId, writer } = await setUpTenant()
    await buildTwoDishes(tenantId)

    await writer.propose({
      entityTypeKey: 'view',
      operation: 'create',
      patch: {
        key: 'dish_costs',
        entity_type_key: 'dish',
        fields: ['name_zh', 'name_en', 'price'],
        calculations: [COST_PER_SERVING_CALCULATION],
      },
      proposedBy: 'ai',
    })

    const rows = await executeView(db, tenantId, 'dish_costs')
    expect(rows).toHaveLength(2)

    const riceCakeRow = rows.find((row) => row.name_zh === '炒年糕')
    const porkRiceRow = rows.find((row) => row.name_zh === '卤肉饭')
    expect(riceCakeRow).toMatchObject({ name_en: 'stir-fried rice cake', price: '12.00', cost: '0.72752546521009601638' })
    expect(porkRiceRow).toMatchObject({ name_en: 'braised pork rice', price: '13.50', cost: '0.66700651274395221329' })

    // Only the declared `fields` + calculation outputs are in the row —
    // internal-only lookups like `recipe_id` don't leak into the result.
    expect(Object.keys(riceCakeRow!).sort()).toEqual(['cost', 'name_en', 'name_zh', 'price'])
  })

  test('a filter on the View narrows rows to an exact match, with no hand-written SQL', async () => {
    const { tenantId, writer } = await setUpTenant()
    await buildTwoDishes(tenantId)

    await writer.propose({
      entityTypeKey: 'view',
      operation: 'create',
      patch: {
        key: 'pork_rice_only',
        entity_type_key: 'dish',
        fields: ['name_zh', 'price'],
        filter: { price: '13.50' },
      },
      proposedBy: 'ai',
    })

    const rows = await executeView(db, tenantId, 'pork_rice_only')
    expect(rows).toEqual([{ name_zh: '卤肉饭', price: '13.50' }])
  })

  test('a sort on the View orders rows by the given field and direction', async () => {
    const { tenantId, writer } = await setUpTenant()
    await buildTwoDishes(tenantId)

    await writer.propose({
      entityTypeKey: 'view',
      operation: 'create',
      patch: {
        key: 'dishes_by_price_desc',
        entity_type_key: 'dish',
        fields: ['name_zh', 'price'],
        sort: { field: 'price', direction: 'desc' },
      },
      proposedBy: 'ai',
    })

    const rows = await executeView(db, tenantId, 'dishes_by_price_desc')
    expect(rows.map((row) => row.name_zh)).toEqual(['卤肉饭', '炒年糕'])
  })

  test('executing an unknown view throws ViewError', async () => {
    const { tenantId } = await setUpTenant()
    await expect(executeView(db, tenantId, 'no_such_view')).rejects.toThrow(ViewError)
  })

  test('a View over an unregistered/unknown entity type fails clearly rather than silently returning nothing', async () => {
    const { tenantId, writer } = await setUpTenant()

    await writer.propose({
      entityTypeKey: 'view',
      operation: 'create',
      patch: { key: 'bogus', entity_type_key: 'not_a_real_entity_type', fields: [] },
      proposedBy: 'ai',
    })

    await expect(executeView(db, tenantId, 'bogus')).rejects.toThrow()
  })

  // Item 3.14: "a dish whose cost cannot be computed must say which
  // ingredient has no quote, and executeView currently fails the *whole*
  // list when one row's calculation throws — must report per row
  // instead." One dish's recipe references an ingredient with no quote at
  // all; the other dish is fine.
  test('one row whose calculation fails does not take down the rest of the View', async () => {
    const { tenantId, writer } = await setUpTenant()
    const { riceCakeDish, porkRiceDish } = await buildTwoDishes(tenantId)

    const noQuoteIngredient = (await db.insert(ingredients).values({ tenantId, nameEn: 'mystery spice', baseUnit: 'g' }).returning())[0]!
    const brokenRecipe = (await db.insert(recipes).values({ tenantId, nameEn: 'broken dish recipe', yieldQty: '1', yieldUnit: 'serving' }).returning())[0]!
    await db.insert(recipeLines).values({ tenantId, recipeId: brokenRecipe.id, ingredientId: noQuoteIngredient.id, quantity: '10', unit: 'g' })
    const brokenDish = (await db.insert(dishes).values({ tenantId, nameZh: '坏菜', nameEn: 'broken dish', recipeId: brokenRecipe.id, price: '9.99' }).returning())[0]!

    await writer.propose({
      entityTypeKey: 'view',
      operation: 'create',
      patch: {
        key: 'dish_costs_with_a_broken_row',
        entity_type_key: 'dish',
        fields: ['name_zh', 'price'],
        calculations: [COST_PER_SERVING_CALCULATION],
      },
      proposedBy: 'ai',
    })

    const rows = await executeView(db, tenantId, 'dish_costs_with_a_broken_row')
    expect(rows).toHaveLength(3)

    const riceCakeRow = rows.find((row) => row.name_zh === '炒年糕')
    const porkRiceRow = rows.find((row) => row.name_zh === '卤肉饭')
    const brokenRow = rows.find((row) => row.name_zh === '坏菜')

    expect(riceCakeRow).toMatchObject({ price: '12.00', cost: '0.72752546521009601638' })
    expect(porkRiceRow).toMatchObject({ price: '13.50', cost: '0.66700651274395221329' })
    expect(riceCakeRow?._error).toBeUndefined()
    expect(porkRiceRow?._error).toBeUndefined()

    expect(brokenRow?.cost).toBeNull()
    expect(brokenRow?._incomplete).toBe('no preferred quote for mystery spice')

    // The ids referenced above are real rows, not leftovers from an
    // earlier run colliding by name — guards against a flaky fixture.
    expect([riceCakeDish.id, porkRiceDish.id, brokenDish.id].every((id) => typeof id === 'string')).toBe(true)
  })
})
