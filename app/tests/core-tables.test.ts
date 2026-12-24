import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { getDishRecipeTree } from '../src/core/recipe-tree.js'
import { db, pool } from '../src/db/client.js'
import {
  dishes,
  ingredients,
  quotes,
  recipeLines,
  recipes,
  suppliers,
} from '../src/db/schema.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function insertIngredient(tenantId: string, nameZh: string, nameEn: string, baseUnit: string) {
  const [row] = await db
    .insert(ingredients)
    .values({ tenantId, nameZh, nameEn, baseUnit })
    .returning()
  if (!row) throw new Error('insert failed')
  return row
}

async function insertRecipe(
  tenantId: string,
  nameZh: string,
  nameEn: string,
  yieldQty: string,
  yieldUnit: string,
) {
  const [row] = await db
    .insert(recipes)
    .values({ tenantId, nameZh, nameEn, yieldQty, yieldUnit })
    .returning()
  if (!row) throw new Error('insert failed')
  return row
}

describe('core tables v1', () => {
  test('registers all core entity types in the catalog, matching core-schema.ts', async () => {
    const catalog = new Catalog(db, randomUUID())
    await registerCoreEntityTypes(catalog)

    const ingredient = await catalog.getEntityType('ingredient')
    const byKey = Object.fromEntries(ingredient?.fields.map((f) => [f.key, f]) ?? [])
    expect(ingredient?.name).toEqual({ zh: '原料', en: 'ingredient' })
    expect(byKey.base_unit?.type).toBe('string')
    expect(byKey.base_unit?.required).toBe(true)

    const recipeLine = await catalog.getEntityType('recipe_line')
    const recipeLineByKey = Object.fromEntries(recipeLine?.fields.map((f) => [f.key, f]) ?? [])
    expect(recipeLineByKey.ingredient_id?.type).toBe('ref')
    expect(recipeLineByKey.ingredient_id?.refEntityTypeKey).toBe('ingredient')
    expect(recipeLineByKey.sub_recipe_id?.refEntityTypeKey).toBe('recipe')
  })

  test('牛腩 resolves to $3.46/lb from its preferred quote among five suppliers', async () => {
    const tenantId = randomUUID()
    const beefBrisket = await insertIngredient(tenantId, '牛腩', 'beef brisket', 'lb')

    const supplierQuotes: Array<{ name: string; price: string }> = [
      { name: 'US Foods', price: '3.89' },
      { name: 'Restaurant Depot', price: '3.72' },
      { name: 'Sysco', price: '3.95' },
      { name: 'Ding Ho Foods', price: '3.46' },
      { name: 'Local Farm Co-op', price: '4.10' },
    ]

    for (const { name, price } of supplierQuotes) {
      const [supplier] = await db.insert(suppliers).values({ tenantId, name }).returning()
      if (!supplier) throw new Error('insert failed')

      await db.insert(quotes).values({
        tenantId,
        ingredientId: beefBrisket.id,
        supplierId: supplier.id,
        pricePerUnit: price,
        unit: 'lb',
        preferred: price === '3.46',
        quotedAt: new Date(),
      })
    }

    const [preferred] = await db
      .select()
      .from(quotes)
      .where(
        and(
          eq(quotes.tenantId, tenantId),
          eq(quotes.ingredientId, beefBrisket.id),
          eq(quotes.preferred, true),
        ),
      )

    expect(preferred?.pricePerUnit).toBe('3.46')
    expect(preferred?.unit).toBe('lb')

    const allQuotes = await db
      .select()
      .from(quotes)
      .where(and(eq(quotes.tenantId, tenantId), eq(quotes.ingredientId, beefBrisket.id)))
    expect(allQuotes).toHaveLength(5)
  })

  test('江西腌萝卜 models correctly as a recipe: yield loss and brine ratios', async () => {
    const tenantId = randomUUID()
    const radish = await insertIngredient(tenantId, '白萝卜', 'daikon radish', 'g')
    const water = await insertIngredient(tenantId, '水', 'water', 'g')
    const rockSugar = await insertIngredient(tenantId, '冰糖', 'rock sugar', 'g')
    const salt = await insertIngredient(tenantId, '盐', 'salt', 'g')
    const vinegar = await insertIngredient(tenantId, '白醋', 'white vinegar', 'g')

    const pickledRadish = await insertRecipe(tenantId, '江西腌萝卜', 'Jiangxi pickled radish', '6500', 'g')

    const lines = [
      { ingredientId: radish.id, quantity: '6500', unit: 'g' },
      { ingredientId: water.id, quantity: '4875', unit: 'g' },
      { ingredientId: rockSugar.id, quantity: '780', unit: 'g' },
      { ingredientId: salt.id, quantity: '195', unit: 'g' },
      { ingredientId: vinegar.id, quantity: '1950', unit: 'g' },
    ]
    for (const line of lines) {
      await db.insert(recipeLines).values({ tenantId, recipeId: pickledRadish.id, ...line })
    }

    const storedLines = await db
      .select()
      .from(recipeLines)
      .where(and(eq(recipeLines.tenantId, tenantId), eq(recipeLines.recipeId, pickledRadish.id)))

    const byIngredient = Object.fromEntries(storedLines.map((l) => [l.ingredientId, l.quantity]))
    expect(byIngredient[radish.id]).toBe('6500')
    expect(byIngredient[water.id]).toBe('4875')
    expect(byIngredient[rockSugar.id]).toBe('780')
    expect(byIngredient[salt.id]).toBe('195')
    expect(byIngredient[vinegar.id]).toBe('1950')
  })

  test('台北卤肉饭 models correctly: one pot yields 20 servings', async () => {
    const tenantId = randomUUID()
    const porkBelly = await insertIngredient(tenantId, '五花肉', 'pork belly', 'g')
    const soySauce = await insertIngredient(tenantId, '酱油', 'soy sauce', 'ml')

    const braisedPorkRice = await insertRecipe(tenantId, '台北卤肉饭', 'Taipei braised pork rice', '20', 'serving')

    await db.insert(recipeLines).values([
      { tenantId, recipeId: braisedPorkRice.id, ingredientId: porkBelly.id, quantity: '2000', unit: 'g' },
      { tenantId, recipeId: braisedPorkRice.id, ingredientId: soySauce.id, quantity: '300', unit: 'ml' },
    ])

    const [stored] = await db
      .select()
      .from(recipes)
      .where(and(eq(recipes.tenantId, tenantId), eq(recipes.id, braisedPorkRice.id)))

    expect(stored?.yieldQty).toBe('20')
    expect(stored?.yieldUnit).toBe('serving')
  })

  test('a recursive query returns the full recipe tree of a dish, through a nested sub-recipe', async () => {
    const tenantId = randomUUID()

    const radish = await insertIngredient(tenantId, '白萝卜', 'daikon radish', 'g')
    const water = await insertIngredient(tenantId, '水', 'water', 'g')
    const riceCake = await insertIngredient(tenantId, '年糕', 'rice cake', 'g')

    const pickledRadish = await insertRecipe(tenantId, '江西腌萝卜', 'Jiangxi pickled radish', '6500', 'g')
    await db.insert(recipeLines).values([
      { tenantId, recipeId: pickledRadish.id, ingredientId: radish.id, quantity: '6500', unit: 'g' },
      { tenantId, recipeId: pickledRadish.id, ingredientId: water.id, quantity: '4875', unit: 'g' },
    ])

    const friedRiceCake = await insertRecipe(
      tenantId,
      '招牌江西炒年糕',
      'signature Jiangxi stir-fried rice cake',
      '1',
      'serving',
    )
    await db.insert(recipeLines).values([
      { tenantId, recipeId: friedRiceCake.id, ingredientId: riceCake.id, quantity: '300', unit: 'g' },
      { tenantId, recipeId: friedRiceCake.id, subRecipeId: pickledRadish.id, quantity: '200', unit: 'g' },
    ])

    const [dish] = await db
      .insert(dishes)
      .values({ tenantId, nameZh: '招牌江西炒年糕', nameEn: 'signature Jiangxi stir-fried rice cake', recipeId: friedRiceCake.id })
      .returning()
    if (!dish) throw new Error('insert failed')

    const tree = await getDishRecipeTree(db, tenantId, dish.id)

    const depth1 = tree.filter((l) => l.depth === 1)
    const depth2 = tree.filter((l) => l.depth === 2)

    expect(depth1).toHaveLength(2)
    expect(depth1.some((l) => l.ingredientId === riceCake.id && l.quantity === '300')).toBe(true)
    expect(depth1.some((l) => l.subRecipeId === pickledRadish.id)).toBe(true)

    expect(depth2).toHaveLength(2)
    expect(depth2.every((l) => l.recipeId === pickledRadish.id)).toBe(true)
    expect(depth2.some((l) => l.ingredientId === radish.id && l.quantity === '6500')).toBe(true)
    expect(depth2.some((l) => l.ingredientId === water.id && l.quantity === '4875')).toBe(true)
  })

  test('recipe_lines rejects a line with both an ingredient and a sub-recipe', async () => {
    const tenantId = randomUUID()
    const ingredient = await insertIngredient(tenantId, '盐', 'salt', 'g')
    const recipe = await insertRecipe(tenantId, '测试配方', 'test recipe', '1', 'each')

    await expect(
      db.insert(recipeLines).values({
        tenantId,
        recipeId: recipe.id,
        ingredientId: ingredient.id,
        subRecipeId: recipe.id,
        quantity: '1',
        unit: 'each',
      }),
    ).rejects.toThrow()
  })

  test('recipe_lines rejects a line with neither an ingredient nor a sub-recipe', async () => {
    const tenantId = randomUUID()
    const recipe = await insertRecipe(tenantId, '测试配方', 'test recipe', '1', 'each')

    await expect(
      db.insert(recipeLines).values({
        tenantId,
        recipeId: recipe.id,
        quantity: '1',
        unit: 'each',
      }),
    ).rejects.toThrow()
  })

  test('recipe_lines rejects a line that references its own recipe as its sub-recipe', async () => {
    const tenantId = randomUUID()
    const recipe = await insertRecipe(tenantId, '测试配方', 'test recipe', '1', 'each')

    await expect(
      db.insert(recipeLines).values({
        tenantId,
        recipeId: recipe.id,
        subRecipeId: recipe.id,
        quantity: '1',
        unit: 'each',
      }),
    ).rejects.toThrow()
  })

  test('no column on the new core tables is a float', async () => {
    const result = await pool.query<{ table_name: string; column_name: string }>(`
      select table_name, column_name
      from information_schema.columns
      where table_schema = 'public'
        and table_name in (
          'ingredients', 'suppliers', 'quotes', 'recipes', 'recipe_lines',
          'dishes', 'channels', 'orders', 'expenses'
        )
        and data_type in ('real', 'double precision')
    `)

    expect(result.rows).toEqual([])
  })
})
