import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerGraphEntityTypes } from '../src/catalog/graph-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'
import { generateToolDefinitions } from '../src/tools/generate.js'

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
  await registerGraphEntityTypes(catalog)
  const ctx: ToolContext = { db, pool, tenantId, catalog }
  return { tenantId, catalog, ctx }
}

describe('AI tools generated from the catalog', () => {
  test('generates create/read/update/search tools per entity type, with risk tiers from the catalog', async () => {
    const { catalog } = await setUpTenant()
    const tools = await generateToolDefinitions(catalog)

    const names = tools.map((t) => t.name)
    expect(names).toEqual(
      expect.arrayContaining(['create_ingredient', 'read_ingredient', 'update_ingredient', 'search_ingredient']),
    )

    const createIngredient = tools.find((t) => t.name === 'create_ingredient')
    expect(createIngredient?.riskTiers?.__create__).toBe('auto')

    const updateDish = tools.find((t) => t.name === 'update_dish')
    expect(updateDish?.riskTiers?.price).toBe('confirm')
    expect(updateDish?.riskTiers?.name_zh).toBe('auto')
  })

  test('registering a new entity type makes new tools appear with no code change', async () => {
    const { catalog } = await setUpTenant()

    const before = await generateToolDefinitions(catalog)
    expect(before.some((t) => t.name === 'create_test_widget')).toBe(false)

    await catalog.registerEntityType({ key: 'test_widget', name: { zh: '测试部件', en: 'test widget' } })
    await catalog.addField({
      entityTypeKey: 'test_widget',
      key: 'label',
      type: 'string',
      required: true,
      name: { zh: '标签', en: 'label' },
    })

    const after = await generateToolDefinitions(catalog)
    expect(after.some((t) => t.name === 'create_test_widget')).toBe(true)
    expect(after.some((t) => t.name === 'search_test_widget')).toBe(true)
  })

  test('adds a new supplier quote for 牛腩 using only the generated tools', async () => {
    const { ctx } = await setUpTenant()

    const ingredient = (await executeTool(ctx, 'create_ingredient', {
      name_zh: '牛腩',
      name_en: 'beef brisket',
      base_unit: 'lb',
    })) as any
    expect(ingredient.status).toBe('approved')

    const supplier = (await executeTool(ctx, 'create_supplier', { name: 'US Foods' })) as any
    expect(supplier.status).toBe('approved')

    const quote = (await executeTool(ctx, 'create_quote', {
      ingredient_id: ingredient.rowId,
      supplier_id: supplier.rowId,
      price_per_unit: '3.46',
      unit: 'lb',
      preferred: true,
      quoted_at: new Date().toISOString(),
    })) as any
    expect(quote.status).toBe('approved')

    const stored = (await executeTool(ctx, 'read_quote', { id: quote.rowId })) as any
    expect(stored.pricePerUnit).toBe('3.46')
    expect(stored.unit).toBe('lb')
  })

  test('queries which dishes use 江西腌萝卜 using only the generated tools', async () => {
    const { ctx } = await setUpTenant()

    const pickledRadish = (await executeTool(ctx, 'create_recipe', {
      name_zh: '江西腌萝卜',
      name_en: 'Jiangxi pickled radish',
      yield_qty: '6500',
      yield_unit: 'g',
    })) as any

    const friedRiceCakeRecipe = (await executeTool(ctx, 'create_recipe', {
      name_zh: '招牌江西炒年糕的配方',
      name_en: 'signature Jiangxi stir-fried rice cake recipe',
      yield_qty: '1',
      yield_unit: 'serving',
    })) as any

    await executeTool(ctx, 'create_recipe_line', {
      recipe_id: friedRiceCakeRecipe.rowId,
      sub_recipe_id: pickledRadish.rowId,
      quantity: '200',
      unit: 'g',
    })

    const dish = (await executeTool(ctx, 'create_dish', {
      name_zh: '招牌江西炒年糕',
      name_en: 'signature Jiangxi stir-fried rice cake',
      recipe_id: friedRiceCakeRecipe.rowId,
      price: '12.00',
    })) as any

    const linesUsingPickledRadish = ((await executeTool(ctx, 'search_recipe_line', {
      sub_recipe_id: pickledRadish.rowId,
    })) as any).rows as any[]
    expect(linesUsingPickledRadish).toHaveLength(1)
    expect(linesUsingPickledRadish[0].recipeId).toBe(friedRiceCakeRecipe.rowId)

    const dishesUsingThatRecipe = ((await executeTool(ctx, 'search_dish', {
      recipe_id: linesUsingPickledRadish[0].recipeId,
    })) as any).rows as any[]
    expect(dishesUsingThatRecipe).toHaveLength(1)
    expect(dishesUsingThatRecipe[0].id).toBe(dish.rowId)
  })

  test('a price change attempted through the generated tools correctly lands in pending', async () => {
    const { ctx } = await setUpTenant()

    const recipe = (await executeTool(ctx, 'create_recipe', {
      name_zh: '测试菜配方',
      name_en: 'test dish recipe',
      yield_qty: '1',
      yield_unit: 'serving',
    })) as any
    const dish = (await executeTool(ctx, 'create_dish', {
      name_zh: '测试菜',
      name_en: 'test dish',
      recipe_id: recipe.rowId,
      price: '12.00',
    })) as any

    const change = (await executeTool(ctx, 'update_dish', { id: dish.rowId, price: '18.00' })) as any
    expect(change.status).toBe('pending')

    const stillOld = (await executeTool(ctx, 'read_dish', { id: dish.rowId })) as any
    expect(stillOld.price).toBe('12.00')
  })

  test('__low_confidence__ pushes a generated create/update tool call to pending (item 3.4)', async () => {
    const { ctx } = await setUpTenant()

    const ingredient = (await executeTool(ctx, 'create_ingredient', {
      name_zh: '不确定食材',
      name_en: 'uncertain ingredient',
      base_unit: 'g',
      __low_confidence__: true,
      __confidence_note__: 'OCR confidence 42%',
    })) as any
    expect(ingredient.status).toBe('pending')
    expect(ingredient.riskReasons).toContain('caller_flagged_low_confidence')

    const approved = (await executeTool(ctx, 'create_ingredient', {
      name_zh: '确信食材',
      name_en: 'confident ingredient',
      base_unit: 'g',
    })) as any
    expect(approved.status).toBe('approved')

    const updated = (await executeTool(ctx, 'update_ingredient', {
      id: approved.rowId,
      base_unit: 'kg',
      __low_confidence__: true,
    })) as any
    expect(updated.status).toBe('pending')
  })

  test('covers the graph layer too: create/read/search equipment through the same generated tools', async () => {
    const { ctx } = await setUpTenant()

    const equipment = (await executeTool(ctx, 'create_equipment', { name: '切肉机 KWS SL-48' })) as any
    expect(equipment.properties.name).toBe('切肉机 KWS SL-48')

    const read = (await executeTool(ctx, 'read_equipment', { id: equipment.nodeId })) as any
    expect(read.properties.name).toBe('切肉机 KWS SL-48')

    const found = ((await executeTool(ctx, 'search_equipment', { name: '切肉机 KWS SL-48' })) as any).rows as any[]
    expect(found.some((n) => n.nodeId === equipment.nodeId)).toBe(true)
  })
})
