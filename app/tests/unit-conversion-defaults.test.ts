import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { calculateCost } from '../src/blocks/cost.js'
import { STANDARD_UNIT_CONVERSIONS, convert, loadConversionEdges, registerStandardUnitConversions, registerUnitConversion } from '../src/blocks/unit-conversion.js'
import { registerYieldRatio } from '../src/blocks/yield-loss.js'
import { createBusinessWithFirstStore } from '../src/business/service.js'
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

async function insertQuote(tenantId: string, ingredientId: string, supplierId: string, pricePerUnit: string, unit: string) {
  await db.insert(quotes).values({ tenantId, ingredientId, supplierId, pricePerUnit, unit, preferred: true, quotedAt: new Date('2026-12-01T00:00:00Z') })
}

async function insertRecipe(tenantId: string, nameEn: string, yieldQty: string, yieldUnit: string) {
  const [row] = await db.insert(recipes).values({ tenantId, nameEn, yieldQty, yieldUnit }).returning()
  if (!row) throw new Error('insert failed')
  return row
}

async function insertIngredientLine(tenantId: string, recipeId: string, ingredientId: string, quantity: string, unit: string) {
  await db.insert(recipeLines).values({ tenantId, recipeId, ingredientId, quantity, unit })
}

describe('item 3.20 — registerStandardUnitConversions', () => {
  test('seeds all nine standard conversions for a fresh tenant', async () => {
    const tenantId = randomUUID()
    await registerStandardUnitConversions(db, tenantId)

    const edges = await loadConversionEdges(db, tenantId)
    expect(edges).toHaveLength(STANDARD_UNIT_CONVERSIONS.length)

    // Spot-check a couple, including one that only resolves by chaining
    // through the shared gram/milliliter hub (kg -> g -> lb).
    await expect(convert(db, tenantId, '1000', 'g', 'kg')).resolves.toBe('1')
    await expect(convert(db, tenantId, '1', 'gal', 'cup')).resolves.toBe('16')
  })

  test('every new business gets them automatically, with no setup call of its own', async () => {
    const { businessId } = await createBusinessWithFirstStore(db, {
      businessName: `Unit Conversion Defaults Test ${randomUUID()}`,
      storeName: 'Main',
      timezone: 'America/New_York',
    })

    const edges = await loadConversionEdges(db, businessId)
    expect(edges.length).toBeGreaterThanOrEqual(STANDARD_UNIT_CONVERSIONS.length)
    await expect(convert(db, businessId, '1', 'lb', 'g')).resolves.toBe('453.59237')
  })
})

describe('item 3.20 acceptance — a new business costs a recipe with no setup', () => {
  async function setUpBusiness() {
    const { businessId } = await createBusinessWithFirstStore(db, {
      businessName: `Unit Conversion Acceptance Test ${randomUUID()}`,
      storeName: 'Main',
      timezone: 'America/New_York',
    })
    return businessId
  }

  test('80 g of an ingredient quoted at $3.00/lb costs the hand-calculated amount with no conversion registered by hand', async () => {
    const tenantId = await setUpBusiness()
    const spice = await insertIngredient(tenantId, 'five spice', 'g')
    const supplier = await insertSupplier(tenantId, 'Chinatown Wholesale')
    await insertQuote(tenantId, spice.id, supplier.id, '3.00', 'lb')

    const recipe = await insertRecipe(tenantId, 'five spice test', '80', 'g')
    await insertIngredientLine(tenantId, recipe.id, spice.id, '80', 'g')

    const result = await calculateCost(db, tenantId, recipe.id, '80', 'g')

    // 80 g / 453.59237 g-per-lb * $3.00/lb, by hand.
    expect(result.totalCost).toBe('0.52910942924370619374')
  })

  test('an 80% yield ratio raises the cost accordingly', async () => {
    const tenantId = await setUpBusiness()
    const spice = await insertIngredient(tenantId, 'five spice', 'g')
    const supplier = await insertSupplier(tenantId, 'Chinatown Wholesale')
    await insertQuote(tenantId, spice.id, supplier.id, '3.00', 'lb')
    await registerYieldRatio(db, tenantId, { ingredientId: spice.id, ratio: '0.8' })

    const recipe = await insertRecipe(tenantId, 'five spice yield test', '80', 'g')
    await insertIngredientLine(tenantId, recipe.id, spice.id, '80', 'g')

    const result = await calculateCost(db, tenantId, recipe.id, '80', 'g')

    // 80 g usable / 0.8 ratio = 100 g raw, then the same lb conversion.
    expect(result.totalCost).toBe('0.66138678655463274216')
  })

  test('an ingredient quoted per case with no case-size conversion fails with exactly what is missing, and succeeds once it is added', async () => {
    const tenantId = await setUpBusiness()
    const cans = await insertIngredient(tenantId, 'canned bamboo shoots', 'can')
    const supplier = await insertSupplier(tenantId, 'US Foods')
    await insertQuote(tenantId, cans.id, supplier.id, '48.00', 'case')

    const recipe = await insertRecipe(tenantId, 'bamboo shoots test', '2', 'can')
    await insertIngredientLine(tenantId, recipe.id, cans.id, '2', 'can')

    expect(await calculateCost(db, tenantId, recipe.id, '2', 'can')).toMatchObject({
      complete: false,
      missing: [{ kind: 'conversion', fromUnit: 'can', toUnit: 'case' }],
    })

    // Once the case size is registered — by hand or by the AI — the same
    // recipe costs out with no other change.
    await registerUnitConversion(db, tenantId, { fromUnit: 'case', toUnit: 'can', factor: '24', ingredientId: cans.id })
    const result = await calculateCost(db, tenantId, recipe.id, '2', 'can')
    expect(result.totalCost).toBe('4')
  })
})
