import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { calculateDishAllergens } from '../src/blocks/allergens.js'
import { calculateDishCost } from '../src/blocks/dish-cost.js'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { recipeLines } from '../src/db/schema.js'
import { getNeededAttention } from '../src/overview/service.js'
import { executeTool } from '../src/tools/execute.js'
import { requiresIndividualConfirmation, Writer } from '../src/writer/service.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const { businessId: tenantId } = await createBusinessWithFirstStore(db, { businessName: 'Dishes', storeName: 'Main', timezone: 'America/New_York' })
  const catalog = new Catalog(db, tenantId)
  const ctx = { db, pool, tenantId, catalog, actorId: 'local-ai' }
  const call = (name: string, input: Record<string, unknown>) => executeTool(ctx, name, input) as Promise<any>
  return { tenantId, call, writer: new Writer(db, tenantId, catalog) }
}

describe('item 3.36 — dishes without a recipe', () => {
  test('兰州牛肉拉面 is entered with its price, details and no recipe; its cost is not known yet', async () => {
    const { tenantId, call } = await setUp()
    await call('create_menu_category', { name_zh: '汤面' })
    const { rowId } = await call('create_dish', { name_zh: '兰州牛肉拉面', price: '15.99', menu_category_id: '汤面', description_zh: '清汤', description_en: 'Clear broth' })
    const row = await call('read_dish', { id: rowId })
    expect(row).toMatchObject({ price: '15.99', recipeId: null, descriptionZh: '清汤', descriptionEn: 'Clear broth', paused: false, names: { menu_category_id: '汤面' } })
    expect(await call('get_dish_cost', { dish: '兰州牛肉拉面' })).toMatchObject({ complete: false, costSoFar: null, missing: ['兰州牛肉拉面 has no recipe yet'] })
    expect((await call('get_dish_allergens', { dish: '兰州牛肉拉面' })).known).toBe(false)

    // Paused: nobody needs to act on it.
    expect((await getNeededAttention(db, tenantId)).dishCosts.filter((d) => !d.complete)).toHaveLength(1)
    await call('update_dish', { id: rowId, paused: true })
    expect((await getNeededAttention(db, tenantId)).dishCosts.filter((d) => !d.complete)).toEqual([])
  })

  test('可乐 is sold directly from the ingredient, at its quote', async () => {
    const { tenantId, call } = await setUp()
    await call('create_records', {
      groups: [
        { entity_type_key: 'supplier', rows: [{ name: 'S' }] },
        { entity_type_key: 'ingredient', rows: [{ name_zh: '可乐', base_unit: 'each' }] },
        { entity_type_key: 'quote', rows: [{ ingredient_id: '可乐', supplier_id: 'S', pack_quantity: '24', pack_price: '12.00', unit: 'each', preferred: true }] },
        { entity_type_key: 'dish', rows: [{ name_zh: '可乐', ingredient_id: '可乐' }, { name_zh: '两罐可乐', ingredient_id: '可乐', recipe_quantity: '2' }] },
      ],
    })
    const costOf = async (name: string) => calculateDishCost(db, tenantId, (await call('search_dish', { name_zh: name })).rows[0].id)
    expect(await costOf('可乐')).toMatchObject({ complete: true, totalCost: '0.5', portion: { quantity: '1', unit: 'each' } })
    expect(await costOf('两罐可乐')).toMatchObject({ totalCost: '1' })

    await call('create_recipe', { name_zh: '方', yield_qty: '1', yield_unit: 'each' })
    await expect(call('create_dish', { name_zh: 'x', ingredient_id: '可乐', recipe_id: '方' })).rejects.toThrow('not both')
  })
})

describe('item 3.36 — allergens', () => {
  async function noodles() {
    const env = await setUp()
    await env.call('create_records', {
      groups: [
        { entity_type_key: 'ingredient', rows: [{ name_zh: '生抽', base_unit: 'g', allergens: ['soy', 'Wheat'] }, { name_zh: '面', base_unit: 'g', allergens: ['wheat'] }, { name_zh: '盐', base_unit: 'g' }] },
        { entity_type_key: 'recipe', rows: [{ name_zh: '拌面', yield_qty: '1', yield_unit: 'bowl' }, { name_zh: '酱', yield_qty: '100', yield_unit: 'g' }] },
        {
          entity_type_key: 'recipe_line',
          rows: [
            { recipe_id: '拌面', ingredient_id: '面', quantity: '200', unit: 'g' },
            { recipe_id: '拌面', sub_recipe_id: '酱', quantity: '20', unit: 'g' },
            { recipe_id: '酱', ingredient_id: '生抽', quantity_note: '适量' },
            { recipe_id: '酱', ingredient_id: '盐', quantity: '1', unit: 'g' },
          ],
        },
        { entity_type_key: 'dish', rows: [{ name_zh: '拌面', recipe_id: '拌面' }] },
      ],
    })
    const dish = (await env.call('search_dish', {})).rows[0].id as string
    return { ...env, dish, allergens: () => calculateDishAllergens(db, env.tenantId, dish) }
  }

  test('a dish using 生抽 in a sub-recipe, even "适量", lists soy and wheat and where they come from', async () => {
    const { allergens } = await noodles()
    const result = await allergens()
    expect(result.derived.map((d) => [d.allergen, d.from.map((f) => f.name).sort()])).toEqual([
      ['soy', ['生抽']],
      ['wheat', ['生抽', '面'].sort()],
    ])
    // Nothing stated is not a difference.
    expect(result).toMatchObject({ known: true, stated: [], onlyDerived: [], onlyStated: [] })
  })

  test('stated allergens wait for their own confirmation, and differences are shown both ways', async () => {
    const { call, dish, allergens, writer } = await noodles()
    const change = await call('update_dish', { id: dish, stated_allergens: ['Soy', 'peanut'] })
    expect(change.status).toBe('pending')
    expect(requiresIndividualConfirmation('dish', { stated_allergens: [] })).toBe(true)
    await writer.approve(change.id, 'owner')
    expect(await allergens()).toMatchObject({ stated: ['peanut', 'soy'], onlyDerived: ['wheat'], onlyStated: ['peanut'] })
  })

  test('a recipe cycle ends instead of hanging, and another business sees nothing', async () => {
    const { tenantId, call, dish, allergens } = await noodles()
    const recipe = async (name: string) => (await call('search_recipe', { name_zh: name })).rows[0].id as string
    await db.insert(recipeLines).values({ tenantId, recipeId: await recipe('酱'), subRecipeId: await recipe('拌面'), quantity: '1', unit: 'bowl' })
    expect((await allergens()).derived).toHaveLength(2)
    await expect(calculateDishAllergens(db, randomUUID(), dish)).rejects.toThrow('no such dish')
  })
})
