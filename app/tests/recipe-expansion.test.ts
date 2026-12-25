import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { RecipeExpansionError, expandRecipe } from '../src/blocks/recipe-expansion.js'
import { registerUnitConversion } from '../src/blocks/unit-conversion.js'
import { db, pool } from '../src/db/client.js'
import { ingredients, recipeLines, recipes } from '../src/db/schema.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function insertIngredient(tenantId: string, nameEn: string, baseUnit: string) {
  const [row] = await db.insert(ingredients).values({ tenantId, nameEn, baseUnit }).returning()
  if (!row) throw new Error('insert failed')
  return row
}

async function insertRecipe(tenantId: string, nameEn: string, yieldQty: string, yieldUnit: string) {
  const [row] = await db.insert(recipes).values({ tenantId, nameEn, yieldQty, yieldUnit }).returning()
  if (!row) throw new Error('insert failed')
  return row
}

async function insertIngredientLine(
  tenantId: string,
  recipeId: string,
  ingredientId: string,
  quantity: string,
  unit: string,
) {
  await db.insert(recipeLines).values({ tenantId, recipeId, ingredientId, quantity, unit })
}

async function insertSubRecipeLine(tenantId: string, recipeId: string, subRecipeId: string, quantity: string, unit: string) {
  await db.insert(recipeLines).values({ tenantId, recipeId, subRecipeId, quantity, unit })
}

function byIngredient(lines: Array<{ ingredientId: string; quantity: string; unit: string }>, ingredientId: string) {
  return lines.find((line) => line.ingredientId === ingredientId)
}

describe('recipe expansion against real NoodleFan fixtures', () => {
  test('招牌江西炒年糕 expands through its 江西腌萝卜 sub-recipe into one flat, scaled, merged list', async () => {
    const tenantId = randomUUID()

    const riceCake = await insertIngredient(tenantId, 'rice cake', 'g')
    const daikon = await insertIngredient(tenantId, 'daikon radish', 'g')
    const water = await insertIngredient(tenantId, 'water', 'g')
    const rockSugar = await insertIngredient(tenantId, 'rock sugar', 'g')
    const salt = await insertIngredient(tenantId, 'salt', 'g')
    const vinegar = await insertIngredient(tenantId, 'white vinegar', 'g')

    // 江西腌萝卜: declared yield 6500 g from these raw ingredient lines
    // (CLAUDE.md's canonical fixture — no yield loss modeled yet, that's
    // item 2.3; this recipe's declared yield equals its raw input here).
    const pickledRadish = await insertRecipe(tenantId, 'Jiangxi pickled radish', '6500', 'g')
    await insertIngredientLine(tenantId, pickledRadish.id, daikon.id, '6500', 'g')
    await insertIngredientLine(tenantId, pickledRadish.id, water.id, '4875', 'g')
    await insertIngredientLine(tenantId, pickledRadish.id, rockSugar.id, '780', 'g')
    await insertIngredientLine(tenantId, pickledRadish.id, salt.id, '195', 'g')
    await insertIngredientLine(tenantId, pickledRadish.id, vinegar.id, '1950', 'g')

    // 招牌江西炒年糕 uses 300 g of rice cake directly, plus 200 g of the
    // 6500 g pickled-radish batch — a 200/6500 slice of every one of its
    // ingredient lines.
    const friedRiceCake = await insertRecipe(tenantId, 'signature Jiangxi stir-fried rice cake', '1', 'serving')
    await insertIngredientLine(tenantId, friedRiceCake.id, riceCake.id, '300', 'g')
    await insertSubRecipeLine(tenantId, friedRiceCake.id, pickledRadish.id, '200', 'g')

    const expanded = await expandRecipe(db, tenantId, friedRiceCake.id)

    expect(expanded).toHaveLength(6)
    expect(byIngredient(expanded, riceCake.id)).toEqual({ ingredientId: riceCake.id, quantity: '300', unit: 'g' })
    expect(byIngredient(expanded, daikon.id)).toEqual({ ingredientId: daikon.id, quantity: '200', unit: 'g' })
    expect(byIngredient(expanded, water.id)).toEqual({ ingredientId: water.id, quantity: '150', unit: 'g' })
    expect(byIngredient(expanded, rockSugar.id)).toEqual({ ingredientId: rockSugar.id, quantity: '24', unit: 'g' })
    expect(byIngredient(expanded, salt.id)).toEqual({ ingredientId: salt.id, quantity: '6', unit: 'g' })
    expect(byIngredient(expanded, vinegar.id)).toEqual({ ingredientId: vinegar.id, quantity: '60', unit: 'g' })
  })

  test('台北卤肉饭 (a flat recipe with no sub-recipes) expands to exactly its own lines', async () => {
    const tenantId = randomUUID()
    const porkBelly = await insertIngredient(tenantId, 'pork belly', 'g')
    const soySauce = await insertIngredient(tenantId, 'soy sauce', 'ml')

    const braisedPorkRice = await insertRecipe(tenantId, 'Taipei braised pork rice', '20', 'serving')
    await insertIngredientLine(tenantId, braisedPorkRice.id, porkBelly.id, '2000', 'g')
    await insertIngredientLine(tenantId, braisedPorkRice.id, soySauce.id, '300', 'ml')

    const expanded = await expandRecipe(db, tenantId, braisedPorkRice.id)

    expect(expanded).toHaveLength(2)
    expect(byIngredient(expanded, porkBelly.id)).toEqual({ ingredientId: porkBelly.id, quantity: '2000', unit: 'g' })
    expect(byIngredient(expanded, soySauce.id)).toEqual({ ingredientId: soySauce.id, quantity: '300', unit: 'ml' })
  })
})

describe('recipe expansion: unit normalization and merging across branches', () => {
  test('a line specified in a different unit than the ingredient base unit is converted via the 2.1 block', async () => {
    const tenantId = randomUUID()
    const flour = await insertIngredient(tenantId, 'flour', 'g')
    await registerUnitConversion(db, tenantId, { fromUnit: 'kg', toUnit: 'g', factor: '1000' })

    const dough = await insertRecipe(tenantId, 'dough', '1', 'batch')
    await insertIngredientLine(tenantId, dough.id, flour.id, '1.5', 'kg')

    const expanded = await expandRecipe(db, tenantId, dough.id)

    expect(expanded).toEqual([{ ingredientId: flour.id, quantity: '1500', unit: 'g' }])
  })

  test('the same ingredient reached directly and through a sub-recipe, in different units, is merged into one total', async () => {
    const tenantId = randomUUID()
    const salt = await insertIngredient(tenantId, 'salt', 'g')
    await registerUnitConversion(db, tenantId, { fromUnit: 'kg', toUnit: 'g', factor: '1000' })

    const brine = await insertRecipe(tenantId, 'brine', '1', 'batch')
    await insertIngredientLine(tenantId, brine.id, salt.id, '0.1', 'kg')

    const marinade = await insertRecipe(tenantId, 'marinade', '1', 'batch')
    await insertIngredientLine(tenantId, marinade.id, salt.id, '50', 'g')
    await insertSubRecipeLine(tenantId, marinade.id, brine.id, '1', 'batch')

    const expanded = await expandRecipe(db, tenantId, marinade.id)

    expect(expanded).toEqual([{ ingredientId: salt.id, quantity: '150', unit: 'g' }])
  })
})

describe('recipe expansion: cycle detection', () => {
  test('an indirect cycle (A uses B uses A) is rejected rather than looping forever', async () => {
    const tenantId = randomUUID()
    const recipeA = await insertRecipe(tenantId, 'A', '1', 'batch')
    const recipeB = await insertRecipe(tenantId, 'B', '1', 'batch')
    await insertSubRecipeLine(tenantId, recipeA.id, recipeB.id, '1', 'batch')
    await insertSubRecipeLine(tenantId, recipeB.id, recipeA.id, '1', 'batch')

    await expect(expandRecipe(db, tenantId, recipeA.id)).rejects.toThrow(RecipeExpansionError)
  })
})
