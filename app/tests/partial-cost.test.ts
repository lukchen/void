import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, test } from 'vitest'
import { calculateDishCost } from '../src/blocks/dish-cost.js'
import { expandRecipe } from '../src/blocks/recipe-expansion.js'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { triggers } from '../src/db/schema.js'
import { runCalculationField } from '../src/features/calculation.js'
import { renderOutput } from '../src/outputs/service.js'
import { executeTool } from '../src/tools/execute.js'
import { checkConditionTrigger } from '../src/triggers/service.js'
import { executeView } from '../src/views/service.js'

afterAll(async () => {
  await pool.end()
})

// 江西香辣牛肉泡粉: noodles 200 g at 0.01, a broth sub-recipe of water and
// beef, and later the lard the recipe only calls "适量".
async function setUp() {
  const { businessId: tenantId } = await createBusinessWithFirstStore(db, { businessName: 'Partial', storeName: 'Main', timezone: 'America/New_York' })
  const ctx = { db, pool, tenantId, catalog: new Catalog(db, tenantId), actorId: 'local-ai' }
  const call = (name: string, input: Record<string, unknown>) => executeTool(ctx, name, input) as Promise<any>
  const quote = (ingredient: string, price: string) => ({ ingredient_id: ingredient, supplier_id: 'S', price_per_unit: price, unit: 'g', preferred: true, quoted_at: '2026-12-01' })
  await call('create_records', {
    groups: [
      { entity_type_key: 'supplier', rows: [{ name: 'S' }] },
      { entity_type_key: 'ingredient', rows: [...['米粉', '牛肉', '猪油'].map((name_zh) => ({ name_zh, base_unit: 'g' })), { name_zh: '水', base_unit: 'g', costs_nothing: true }] },
      { entity_type_key: 'quote', rows: [quote('米粉', '0.01'), quote('牛肉', '0.02')] },
      { entity_type_key: 'recipe', rows: [{ name_zh: '泡粉', yield_qty: '1', yield_unit: 'bowl' }, { name_zh: '汤', yield_qty: '1000', yield_unit: 'g' }] },
      {
        entity_type_key: 'recipe_line',
        rows: [
          { recipe_id: '泡粉', ingredient_id: '米粉', quantity: '200', unit: 'g' },
          { recipe_id: '泡粉', sub_recipe_id: '汤', quantity: '500', unit: 'g' },
          { recipe_id: '汤', ingredient_id: '牛肉', quantity: '100', unit: 'g' },
          { recipe_id: '汤', ingredient_id: '水', quantity: '900', unit: 'g' },
        ],
      },
      { entity_type_key: 'dish', rows: [{ name_zh: '江西香辣牛肉泡粉', recipe_id: '泡粉' }] },
    ],
  })
  const dish = (await call('search_dish', {})).rows[0]
  const cost = () => calculateDishCost(db, tenantId, dish.id)
  const addLard = () => call('create_recipe_line', { recipe_id: '泡粉', ingredient_id: '猪油', quantity_note: '适量' })
  return { tenantId, call, dish, cost, addLard }
}

const LARD = 'the recipe gives no amount for 猪油 ("适量")'

describe('item 3.34 — unknown amounts are visible', () => {
  test('adding 猪油 "适量" keeps the partial cost, marks it incomplete and names 猪油', async () => {
    const { call, cost, addLard } = await setUp()
    expect(await cost()).toMatchObject({ complete: true, totalCost: '3', missing: [] }) // 200 x 0.01 + 50 x 0.02

    await addLard()
    const after = await cost()
    expect(after).toMatchObject({ complete: false, totalCost: null, costSoFar: '3', missing: [{ kind: 'amount', name: '猪油', note: '适量' }] })

    const tool = await call('get_dish_cost', { dish: '江西香辣牛肉泡粉' })
    expect(tool).toMatchObject({ complete: false, costSoFar: '3', missing: [LARD] })
    expect('totalCost' in tool).toBe(false)
    expect((await call('get_needed_attention', {})).dishesWithIncompleteCost).toEqual([{ id: expect.any(String), name: '江西香辣牛肉泡粉', reason: LARD }])
  })

  test('water costs nothing without a quote, and an unknown amount of it leaves nothing out', async () => {
    const { tenantId, call, cost } = await setUp()
    const water = (await cost()).lines.find((line) => line.ingredientName === '水')
    expect(water).toMatchObject({ quoteId: null, pricePerUnit: '0', lineCost: '0' })
    await call('create_recipe_line', { recipe_id: '泡粉', ingredient_id: '水', quantity_note: '适量' })
    expect(await cost()).toMatchObject({ complete: true, totalCost: '3' })
    // Item 3.43: an ingredient with no quote is a gap only once some
    // dish's cost actually depends on it — 猪油 is not in any recipe in
    // this test, so it is not a cause anything here needs the owner's
    // attention for.
    expect((await call('get_needed_attention', {})).gaps).toEqual([])
    expect(await runCalculationField(db, tenantId, 'preferred_quote_price', { ingredientId: water!.ingredientId }, 'pricePerUnit')).toEqual({ value: '0', incomplete: null })
  })

  test('a sub-recipe of unknown amount is reported by its name, once', async () => {
    const { call, cost } = await setUp()
    await call('create_recipe_line', { recipe_id: '泡粉', sub_recipe_id: '汤', quantity_note: '少许' })
    await call('create_recipe_line', { recipe_id: '泡粉', sub_recipe_id: '汤', quantity_note: '少许' })
    expect((await cost()).missing).toMatchObject([{ kind: 'amount', entityTypeKey: 'recipe', name: '汤', note: '少许' }])
  })

  test('views, triggers and outputs never take a partial cost for the final one', async () => {
    const { tenantId, call, dish, addLard } = await setUp()
    const calculation = { block_type: 'calculation', block_key: 'dish_cost', row_field: 'id', row_param: 'dishId' }
    await call('create_view', {
      key: 'costs', entity_type_key: 'dish', fields: ['name_zh'], filter: {},
      calculations: [{ ...calculation, output_key: 'cost', result_field: 'totalCost' }, { ...calculation, output_key: 'known', result_field: 'costSoFar' }],
    })
    await call('create_trigger', {
      key: 'dear', kind: 'condition', schedule: '*/5 * * * *',
      condition: { block_key: 'dish_cost', params: { dishId: dish.id }, result_field: 'costSoFar', operator: 'gt', threshold: '1' },
    })
    await call('create_output', { key: 'card', template: 'cost {{cost}}', calculations: [{ block_key: 'dish_cost', output_key: 'cost', result_field: 'costSoFar' }] })
    await addLard()

    expect(await executeView(db, tenantId, 'costs')).toEqual([{ name_zh: '江西香辣牛肉泡粉', cost: null, known: '3', _incomplete: LARD }])
    await expect(checkConditionTrigger(db, tenantId, 'dear')).rejects.toThrow(LARD)
    expect((await db.select().from(triggers).where(eq(triggers.tenantId, tenantId)))[0]!.lastFiredAt).toBeNull()
    await expect(renderOutput(db, tenantId, 'card', { dishId: dish.id })).rejects.toThrow(LARD)
  })

  test('a line needs an amount or a note, and an amount needs its unit; without a collector, expansion refuses to guess', async () => {
    const { tenantId, call, addLard } = await setUp()
    await expect(call('create_recipe_line', { recipe_id: '泡粉', ingredient_id: '猪油' })).rejects.toThrow('quantity_note')
    await expect(call('create_recipe_line', { recipe_id: '泡粉', ingredient_id: '猪油', quantity: '5' })).rejects.toThrow('needs its unit')
    const line = await addLard()
    const recipe = (await call('search_recipe', { name_zh: '泡粉' })).rows[0]
    await expect(expandRecipe(db, tenantId, recipe.id)).rejects.toThrow(LARD)

    // The amount becomes known later.
    await call('update_recipe_line', { id: line.rowId, quantity: '5', unit: 'g', quantity_note: null })
    expect((await expandRecipe(db, tenantId, recipe.id)).some((l) => l.quantity === '5')).toBe(true)
  })
})
