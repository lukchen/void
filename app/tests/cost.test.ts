import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { calculateCost } from '../src/blocks/cost.js'
import { registerUnitConversion } from '../src/blocks/unit-conversion.js'
import { registerYieldRatio } from '../src/blocks/yield-loss.js'
import { db, pool } from '../src/db/client.js'
import { ingredients, quotes, recipeLines, recipes, suppliers } from '../src/db/schema.js'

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

async function insertSupplier(tenantId: string, name: string) {
  const [row] = await db.insert(suppliers).values({ tenantId, name }).returning()
  if (!row) throw new Error('insert failed')
  return row
}

async function insertQuote(
  tenantId: string,
  ingredientId: string,
  supplierId: string,
  pricePerUnit: string,
  unit: string,
  preferred: boolean,
  quotedAt: Date,
) {
  await db.insert(quotes).values({ tenantId, ingredientId, supplierId, pricePerUnit, unit, preferred, quotedAt })
}

async function insertRecipe(tenantId: string, nameEn: string, yieldQty: string, yieldUnit: string) {
  const [row] = await db.insert(recipes).values({ tenantId, nameEn, yieldQty, yieldUnit }).returning()
  if (!row) throw new Error('insert failed')
  return row
}

async function insertIngredientLine(tenantId: string, recipeId: string, ingredientId: string, quantity: string, unit: string) {
  await db.insert(recipeLines).values({ tenantId, recipeId, ingredientId, quantity, unit })
}

describe('cost aggregation against the 台北卤肉饭 fixture', () => {
  async function buildBraisedPorkRice(tenantId: string) {
    const porkBelly = await insertIngredient(tenantId, 'pork belly', 'g')
    const soySauce = await insertIngredient(tenantId, 'soy sauce', 'ml')
    const usFoods = await insertSupplier(tenantId, 'US Foods')
    const sysco = await insertSupplier(tenantId, 'Sysco')

    await registerUnitConversion(db, tenantId, { fromUnit: 'lb', toUnit: 'g', factor: '453.59237' })
    await registerUnitConversion(db, tenantId, { fromUnit: 'gal', toUnit: 'ml', factor: '3785.411784' })

    const quotedAt = new Date('2026-12-01T00:00:00Z')
    await insertQuote(tenantId, porkBelly.id, usFoods.id, '2.95', 'lb', true, quotedAt)
    await insertQuote(tenantId, soySauce.id, sysco.id, '4.20', 'gal', true, quotedAt)

    const recipe = await insertRecipe(tenantId, 'Taipei braised pork rice', '20', 'serving')
    await insertIngredientLine(tenantId, recipe.id, porkBelly.id, '2000', 'g')
    await insertIngredientLine(tenantId, recipe.id, soySauce.id, '300', 'ml')

    return { recipe, porkBelly, soySauce, usFoods, sysco }
  }

  test('matches a hand calculation from 五花肉 and 酱油\'s preferred quotes, for the full 20-serving pot', async () => {
    const tenantId = randomUUID()
    const { recipe, porkBelly, soySauce } = await buildBraisedPorkRice(tenantId)

    const result = await calculateCost(db, tenantId, recipe.id, '20', 'serving')

    const porkLine = result.lines.find((line) => line.ingredientId === porkBelly.id)
    const soyLine = result.lines.find((line) => line.ingredientId === soySauce.id)
    expect(porkLine?.lineCost).toBe('13.007273468907777262')
    expect(soyLine?.lineCost).toBe('0.33285678597126700338')
    expect(result.totalCost).toBe('13.340130254879044265')
  })

  test('scaling to a different target quantity changes the cost proportionally', async () => {
    const tenantId = randomUUID()
    const { recipe } = await buildBraisedPorkRice(tenantId)

    const full = await calculateCost(db, tenantId, recipe.id, '20', 'serving')
    const quarter = await calculateCost(db, tenantId, recipe.id, '5', 'serving')

    expect(quarter.totalCost).toBe('3.3350325637197610664')
    expect(quarter.totalCost).not.toBe(full.totalCost)
  })

  test('changing the preferred quote changes the cost immediately (live prices, rule 6)', async () => {
    const tenantId = randomUUID()
    const { recipe, porkBelly, usFoods } = await buildBraisedPorkRice(tenantId)

    const before = await calculateCost(db, tenantId, recipe.id, '20', 'serving')

    // A new, more recent preferred quote for pork belly — append-only,
    // per core-schema.ts's convention (the old row is left as-is).
    await insertQuote(tenantId, porkBelly.id, usFoods.id, '3.50', 'lb', true, new Date('2026-12-20T00:00:00Z'))

    const after = await calculateCost(db, tenantId, recipe.id, '20', 'serving')

    expect(after.totalCost).not.toBe(before.totalCost)
    const porkLineAfter = after.lines.find((line) => line.ingredientId === porkBelly.id)
    expect(porkLineAfter?.pricePerUnit).toBe('3.50')
  })

  test('an ingredient with no preferred quote leaves the cost incomplete, naming it', async () => {
    const tenantId = randomUUID()
    const porkBelly = await insertIngredient(tenantId, 'pork belly', 'g')
    const recipe = await insertRecipe(tenantId, 'no quotes', '1', 'batch')
    await insertIngredientLine(tenantId, recipe.id, porkBelly.id, '100', 'g')

    expect(await calculateCost(db, tenantId, recipe.id, '1', 'batch')).toMatchObject({
      complete: false,
      totalCost: null,
      costSoFar: null,
      missing: [{ kind: 'quote', name: 'pork belly' }],
    })
  })
})

describe('cost aggregation composes yield loss (2.3): raw purchase quantity, not usable quantity, is costed', () => {
  test('an ingredient with a registered yield ratio is costed on its inflated raw quantity', async () => {
    const tenantId = randomUUID()
    const daikon = await insertIngredient(tenantId, 'daikon radish', 'g')
    const supplier = await insertSupplier(tenantId, 'Ding Ho')
    await insertQuote(tenantId, daikon.id, supplier.id, '0.01', 'g', true, new Date('2026-12-01T00:00:00Z'))
    await registerYieldRatio(db, tenantId, { ingredientId: daikon.id, ratio: '0.9' })

    const recipe = await insertRecipe(tenantId, 'peeled daikon test', '1000', 'g')
    await insertIngredientLine(tenantId, recipe.id, daikon.id, '1000', 'g')

    const result = await calculateCost(db, tenantId, recipe.id, '1000', 'g')

    const line = result.lines[0]
    // 1000 g usable / 0.9 ratio = 1000/0.9 g raw, at $0.01/g.
    expect(line?.quantity).toBe('1111.1111111111111111')
    expect(line?.lineCost).toBe('11.111111111111111111')
  })
})
