import { afterAll, describe, expect, test } from 'vitest'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'

afterAll(async () => {
  await pool.end()
})

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/

async function setUp() {
  const { businessId: tenantId } = await createBusinessWithFirstStore(db, { businessName: 'Check', storeName: 'Main', timezone: 'America/New_York' })
  const catalog = new Catalog(db, tenantId)
  const ctx: ToolContext = { db, pool, tenantId, catalog }
  const call = (name: string, input: Record<string, unknown> = {}) => executeTool(ctx, name, input) as Promise<any>
  const create = async (type: string, input: Record<string, unknown>) => (await call(`create_${type}`, input)).rowId as string
  return { ctx, call, create }
}

async function dishWithGaps() {
  const env = await setUp()
  const { create } = env
  const chili = await create('ingredient', { name_zh: '小米辣', name_en: "bird's eye chili", base_unit: 'g' })
  const noodle = await create('ingredient', { name_zh: '粗面', base_unit: 'g' })
  const oil = await create('ingredient', { name_zh: '植物油', base_unit: 'g' })
  const supplier = await create('supplier', { name: 'Ding Ho' })
  await create('quote', { ingredient_id: oil, supplier_id: supplier, price_per_unit: '0.01', unit: 'g', quoted_at: '2026-12-01', preferred: true })
  const recipe = await create('recipe', { name_zh: '拌面', yield_qty: '1', yield_unit: 'bowl' })
  await create('recipe_line', { recipe_id: recipe, ingredient_id: chili, quantity: '5', unit: 'g' })
  await create('recipe_line', { recipe_id: recipe, ingredient_id: noodle, quantity: '1', unit: 'portion' })
  await create('recipe_line', { recipe_id: recipe, ingredient_id: oil, quantity: '20', unit: 'g' })
  const dish = await create('dish', { name_zh: '小米辣拌面', recipe_id: recipe })
  return { ...env, chili, noodle, supplier, recipe, dish }
}

describe('item 3.31 — the AI checks its own work', () => {
  test('get_dish_cost names everything missing at once, then costs line by line once it is there', async () => {
    const { call, create, chili, noodle, supplier } = await dishWithGaps()

    const before = await call('get_dish_cost', { dish: '小米辣拌面' })
    expect(before).toMatchObject({ complete: false, costSoFar: '0.2' })
    expect(before.totalCost).toBeUndefined()
    expect(before.missing.sort()).toEqual(["no preferred quote for 小米辣 / bird's eye chili", 'no conversion from "portion" to "g" for 粗面'].sort())

    await create('quote', { ingredient_id: chili, supplier_id: supplier, price_per_unit: '0.02', unit: 'g', quoted_at: '2026-12-01', preferred: true })
    await create('quote', { ingredient_id: noodle, supplier_id: supplier, price_per_unit: '0.005', unit: 'g', quoted_at: '2026-12-01', preferred: true })
    await create('unit_conversion', { ingredient_id: noodle, from_unit: 'portion', to_unit: 'g', factor: '200' })
    const after = await call('get_dish_cost', { dish: '小米辣拌面' })
    expect(after).toMatchObject({ complete: true, totalCost: '1.3' })
    expect(after.lines).toHaveLength(3)
    expect(after.lines.find((l: any) => l.ingredientId === chili)).toMatchObject({ ingredientName: "小米辣 / bird's eye chili", supplier: 'Ding Ho', lineCost: '0.1' })
  })

  test('a dish name that matches nothing, or several, is an error with candidates', async () => {
    const { call, create, dish, recipe } = await dishWithGaps()
    await expect(call('get_dish_cost', { dish: '小米辣面' })).rejects.toThrow(/is named .*Similar: 小米辣拌面/)
    const other = await create('dish', { name_zh: '小米辣拌面', recipe_id: recipe })
    const ambiguous = call('get_dish_cost', { dish: '小米辣拌面' })
    await expect(ambiguous).rejects.toThrow(dish)
    await expect(call('get_dish_cost', { dish: '小米辣拌面' })).rejects.toThrow(other)
  })

  test('get_needed_attention gives names and reasons, never bare ids', async () => {
    const { call } = await dishWithGaps()
    const needed = await call('get_needed_attention')
    expect(needed.dishesWithIncompleteCost).toHaveLength(1)
    expect(needed.dishesWithIncompleteCost[0]).toMatchObject({ name: '小米辣拌面' })
    expect(needed.dishesWithIncompleteCost[0].reason).not.toMatch(UUID)
    // Item 3.43: the same gaps, grouped by cause, that the Home page shows.
    expect(needed.gaps.map((g: any) => g.name).sort()).toEqual(["小米辣 / bird's eye chili", '粗面'].sort())
    expect(needed.gaps.every((g: any) => g.affectedDishes === 1)).toBe(true)
    expect(needed.gaps.find((g: any) => g.kind === 'conversion').reason).not.toMatch(UUID)
  })

  test('get_needed_attention combines every dish with no recipe into one gap, not one per dish', async () => {
    const { call, create } = await setUp()
    await create('dish', { name_zh: '新菜A' })
    await create('dish', { name_zh: '新菜B' })

    const needed = await call('get_needed_attention')

    const noRecipe = needed.gaps.filter((g: any) => g.kind === 'no_recipe')
    expect(noRecipe).toHaveLength(1)
    expect(noRecipe[0]).toMatchObject({ id: null, name: null, affectedDishes: 2 })
    expect(noRecipe[0].reason).not.toMatch(UUID)
  })

  test('search returns the total, pages without repeats, and matches part of a name in either language', async () => {
    const { call } = await setUp()
    const rows = Array.from({ length: 120 }, (_, i) => ({ name_zh: `原料${i}`, name_en: `item ${i}%`, base_unit: 'g' }))
    await call('batch_create', { entity_type_key: 'ingredient', rows })

    const first = await call('search_ingredient')
    const second = await call('search_ingredient', { __offset__: 100 })
    expect([first.total, first.rows.length, second.rows.length]).toEqual([120, 100, 20])
    expect(new Set([...first.rows, ...second.rows].map((r: any) => r.id)).size).toBe(120)

    expect((await call('search_ingredient', { __query__: '料11' })).total).toBe(11) // 11, 110-119
    expect((await call('search_ingredient', { __query__: 'ITEM 7%' })).total).toBe(1) // "%" is a character, not a wildcard
    await expect(call('search_quote', { __query__: 'x' })).rejects.toThrow('no name')
    await expect(call('search_ingredient', { __limit__: 5000 })).rejects.toThrow('__limit__')
  })

  test('rows and changes say what their ids refer to', async () => {
    const { call, chili } = await dishWithGaps()
    const lines = await call('search_recipe_line', { ingredient_id: chili })
    expect(lines.rows[0].names).toEqual({ recipe_id: '拌面', ingredient_id: "小米辣 / bird's eye chili" })
    const changes = await call('list_changes', { entity_type_key: 'dish' })
    expect(changes[0].names).toEqual({ row: '小米辣拌面', recipe_id: '拌面' })
  })
})
