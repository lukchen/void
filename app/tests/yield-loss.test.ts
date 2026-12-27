import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { expandRecipe } from '../src/blocks/recipe-expansion.js'
import { YieldLossError, applyYieldLoss, ratioFromQuantities, rawQuantityFor, registerYieldRatio, scaleToYield } from '../src/blocks/yield-loss.js'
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

async function insertIngredientLine(tenantId: string, recipeId: string, ingredientId: string, quantity: string, unit: string) {
  await db.insert(recipeLines).values({ tenantId, recipeId, ingredientId, quantity, unit })
}

function byIngredient(lines: Array<{ ingredientId: string; quantity: string; unit: string }>, ingredientId: string) {
  return lines.find((line) => line.ingredientId === ingredientId)
}

describe('rawQuantityFor (pure algorithm, no DB)', () => {
  test('divides usable quantity by the ratio to get the raw quantity needed', () => {
    expect(rawQuantityFor('900', '0.9')).toBe('1000')
  })

  test('a ratio of 1 (no loss) leaves the quantity unchanged', () => {
    expect(rawQuantityFor('500', '1')).toBe('500')
  })

  test('rejects a non-positive ratio', () => {
    expect(() => rawQuantityFor('500', '0')).toThrow(YieldLossError)
    expect(() => rawQuantityFor('500', '-0.5')).toThrow(YieldLossError)
  })
})

describe('ratioFromQuantities (item 3.20 — "ask for yield in plain words")', () => {
  test('10 lb bought -> 8 lb usable gives an 0.8 ratio', () => {
    expect(ratioFromQuantities('10', '8')).toBe('0.8')
  })

  test('no loss at all (raw === usable) gives a ratio of 1', () => {
    expect(ratioFromQuantities('500', '500')).toBe('1')
  })

  test('rejects a non-positive raw quantity', () => {
    expect(() => ratioFromQuantities('0', '0')).toThrow(YieldLossError)
    expect(() => ratioFromQuantities('-10', '5')).toThrow(YieldLossError)
  })

  test('rejects a usable quantity that is not positive, or exceeds the raw quantity (prep never adds weight)', () => {
    expect(() => ratioFromQuantities('10', '0')).toThrow(YieldLossError)
    expect(() => ratioFromQuantities('10', '11')).toThrow(YieldLossError)
  })
})

describe('yield loss and scale-to-weight against the 江西腌萝卜 fixture', () => {
  async function buildPickledRadish(tenantId: string) {
    const daikon = await insertIngredient(tenantId, 'daikon radish', 'g')
    const water = await insertIngredient(tenantId, 'water', 'g')
    const rockSugar = await insertIngredient(tenantId, 'rock sugar', 'g')
    const salt = await insertIngredient(tenantId, 'salt', 'g')
    const vinegar = await insertIngredient(tenantId, 'white vinegar', 'g')

    const recipe = await insertRecipe(tenantId, 'Jiangxi pickled radish', '6500', 'g')
    await insertIngredientLine(tenantId, recipe.id, daikon.id, '6500', 'g')
    await insertIngredientLine(tenantId, recipe.id, water.id, '4875', 'g')
    await insertIngredientLine(tenantId, recipe.id, rockSugar.id, '780', 'g')
    await insertIngredientLine(tenantId, recipe.id, salt.id, '195', 'g')
    await insertIngredientLine(tenantId, recipe.id, vinegar.id, '1950', 'g')

    return { recipe, daikon, water, rockSugar, salt, vinegar }
  }

  test('scaling to the recipe\'s own declared yield (6500 g) returns exactly what expandRecipe does', async () => {
    const tenantId = randomUUID()
    const { recipe } = await buildPickledRadish(tenantId)

    const asDeclared = await expandRecipe(db, tenantId, recipe.id)
    const scaled = await scaleToYield(db, tenantId, recipe.id, '6500', 'g')

    expect(scaled).toEqual(asDeclared)
  })

  test('scaling 6500 g -> 1000 g rescales every line proportionally, exactly (rule 1)', async () => {
    const tenantId = randomUUID()
    const { recipe, daikon, water, rockSugar, salt, vinegar } = await buildPickledRadish(tenantId)

    const scaled = await scaleToYield(db, tenantId, recipe.id, '1000', 'g')

    expect(byIngredient(scaled, daikon.id)?.quantity).toBe('1000')
    expect(byIngredient(scaled, water.id)?.quantity).toBe('750')
    expect(byIngredient(scaled, rockSugar.id)?.quantity).toBe('120')
    expect(byIngredient(scaled, salt.id)?.quantity).toBe('30')
    expect(byIngredient(scaled, vinegar.id)?.quantity).toBe('300')
  })

  test('applying a registered yield ratio inflates only the ingredient it was registered for, not the others', async () => {
    const tenantId = randomUUID()
    const { recipe, daikon, water, rockSugar, salt, vinegar } = await buildPickledRadish(tenantId)

    // Daikon is peeled before pickling — 90% of raw weight is usable.
    // Illustrative ratio, not a measured NoodleFan figure (same caveat as
    // 2.1's density/pack-size fixtures): nothing in the real seed models
    // trim loss yet.
    await registerYieldRatio(db, tenantId, { ingredientId: daikon.id, ratio: '0.9', description: { en: 'peeled daikon' } })

    const usable = await scaleToYield(db, tenantId, recipe.id, '1000', 'g')
    const raw = await applyYieldLoss(db, tenantId, usable)

    // Accounts for the recorded ratio rather than assuming 1:1: daikon's
    // raw quantity is inflated above its usable quantity...
    expect(byIngredient(raw, daikon.id)?.quantity).toBe('1111.1111111111111111')
    // ...while every ingredient with no registered ratio passes through
    // unchanged (ratio defaults to 1 — no loss assumed, not ignored).
    expect(byIngredient(raw, water.id)?.quantity).toBe('750')
    expect(byIngredient(raw, rockSugar.id)?.quantity).toBe('120')
    expect(byIngredient(raw, salt.id)?.quantity).toBe('30')
    expect(byIngredient(raw, vinegar.id)?.quantity).toBe('300')
  })
})

describe('scale-to-weight against a flat recipe (台北卤肉饭, no sub-recipes)', () => {
  test('scaling 20 servings down to 5 servings rescales every line to exactly a quarter', async () => {
    const tenantId = randomUUID()
    const porkBelly = await insertIngredient(tenantId, 'pork belly', 'g')
    const soySauce = await insertIngredient(tenantId, 'soy sauce', 'ml')

    const recipe = await insertRecipe(tenantId, 'Taipei braised pork rice', '20', 'serving')
    await insertIngredientLine(tenantId, recipe.id, porkBelly.id, '2000', 'g')
    await insertIngredientLine(tenantId, recipe.id, soySauce.id, '300', 'ml')

    const scaled = await scaleToYield(db, tenantId, recipe.id, '5', 'serving')

    expect(byIngredient(scaled, porkBelly.id)?.quantity).toBe('500')
    expect(byIngredient(scaled, soySauce.id)?.quantity).toBe('75')
  })
})
