import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerUnitConversion } from '../src/blocks/unit-conversion.js'
import { registerFeatureEntityType } from '../src/catalog/feature-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { features, ingredients, quotes, recipeLines, recipes, suppliers } from '../src/db/schema.js'
import { CalculationBlockError } from '../src/features/calculation.js'
import { FeatureDisabledError, FeatureNotFoundError, evaluateFeature, loadFeature } from '../src/features/service.js'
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
  await registerFeatureEntityType(catalog)
  const writer = new Writer(db, tenantId, catalog)
  return { tenantId, writer }
}

// Same 台北卤肉饭 fixture as tests/cost.test.ts, rebuilt here because a
// Feature test needs its own tenant per case (per-tenant isolation is
// part of the acceptance criterion).
async function buildBraisedPorkRice(tenantId: string) {
  const porkBelly = (await db.insert(ingredients).values({ tenantId, nameEn: 'pork belly', baseUnit: 'g' }).returning())[0]!
  const soySauce = (await db.insert(ingredients).values({ tenantId, nameEn: 'soy sauce', baseUnit: 'ml' }).returning())[0]!
  const usFoods = (await db.insert(suppliers).values({ tenantId, name: 'US Foods' }).returning())[0]!
  const sysco = (await db.insert(suppliers).values({ tenantId, name: 'Sysco' }).returning())[0]!

  await registerUnitConversion(db, tenantId, { fromUnit: 'lb', toUnit: 'g', factor: '453.59237' })
  await registerUnitConversion(db, tenantId, { fromUnit: 'gal', toUnit: 'ml', factor: '3785.411784' })

  const quotedAt = new Date('2026-12-01T00:00:00Z')
  await db.insert(quotes).values({ tenantId, ingredientId: porkBelly.id, supplierId: usFoods.id, pricePerUnit: '2.95', unit: 'lb', preferred: true, quotedAt })
  await db.insert(quotes).values({ tenantId, ingredientId: soySauce.id, supplierId: sysco.id, pricePerUnit: '4.20', unit: 'gal', preferred: true, quotedAt })

  const recipe = (await db.insert(recipes).values({ tenantId, nameEn: 'Taipei braised pork rice', yieldQty: '20', yieldUnit: 'serving' }).returning())[0]!
  await db.insert(recipeLines).values({ tenantId, recipeId: recipe.id, ingredientId: porkBelly.id, quantity: '2000', unit: 'g' })
  await db.insert(recipeLines).values({ tenantId, recipeId: recipe.id, ingredientId: soySauce.id, quantity: '300', unit: 'ml' })

  return { recipe }
}

describe('Feature + Calculation block: dish cost (item 2.5)', () => {
  test('registering "dish cost" as a Feature wrapping the cost-aggregation block evaluates to the same answer as calling the block directly', async () => {
    const { tenantId, writer } = await setUpTenant()
    const { recipe } = await buildBraisedPorkRice(tenantId)

    const record = await writer.propose({
      entityTypeKey: 'feature',
      operation: 'create',
      patch: {
        key: 'dish_cost',
        name_zh: '菜品成本',
        name_en: 'dish cost',
        enabled: true,
        block_type: 'calculation',
        block_key: 'cost_aggregation',
        params: { recipeId: recipe.id, targetQuantity: '20', targetUnit: 'serving' },
      },
      proposedBy: 'ai',
    })
    expect(record.status).toBe('approved')

    const result = (await evaluateFeature(db, tenantId, 'dish_cost')) as { totalCost: string }
    expect(result.totalCost).toBe('13.340130254879044265')
  })

  test("the feature's composition is readable back out of the catalog, not just known from source", async () => {
    const { tenantId, writer } = await setUpTenant()
    const { recipe } = await buildBraisedPorkRice(tenantId)

    await writer.propose({
      entityTypeKey: 'feature',
      operation: 'create',
      patch: {
        key: 'dish_cost',
        enabled: true,
        block_type: 'calculation',
        block_key: 'cost_aggregation',
        params: { recipeId: recipe.id, targetQuantity: '20', targetUnit: 'serving' },
      },
      proposedBy: 'ai',
    })

    const stored = await loadFeature(db, tenantId, 'dish_cost')
    expect(stored.blockType).toBe('calculation')
    expect(stored.blockKey).toBe('cost_aggregation')
    expect(stored.params).toEqual({ recipeId: recipe.id, targetQuantity: '20', targetUnit: 'serving' })
  })

  test('toggling a feature off and back on changes whether it can be evaluated', async () => {
    const { tenantId, writer } = await setUpTenant()
    const { recipe } = await buildBraisedPorkRice(tenantId)

    const record = await writer.propose({
      entityTypeKey: 'feature',
      operation: 'create',
      patch: {
        key: 'dish_cost',
        enabled: true,
        block_type: 'calculation',
        block_key: 'cost_aggregation',
        params: { recipeId: recipe.id, targetQuantity: '20', targetUnit: 'serving' },
      },
      proposedBy: 'ai',
    })

    await writer.propose({ entityTypeKey: 'feature', operation: 'update', rowId: record.rowId, patch: { enabled: false }, proposedBy: 'owner' })
    await expect(evaluateFeature(db, tenantId, 'dish_cost')).rejects.toThrow(FeatureDisabledError)

    await writer.propose({ entityTypeKey: 'feature', operation: 'update', rowId: record.rowId, patch: { enabled: true }, proposedBy: 'owner' })
    const result = (await evaluateFeature(db, tenantId, 'dish_cost')) as { totalCost: string }
    expect(result.totalCost).toBe('13.340130254879044265')
  })

  test("editing one tenant's feature does not affect another tenant's copy of the same key", async () => {
    const tenantA = await setUpTenant()
    const tenantB = await setUpTenant()
    const fixtureA = await buildBraisedPorkRice(tenantA.tenantId)
    const fixtureB = await buildBraisedPorkRice(tenantB.tenantId)

    const recordA = await tenantA.writer.propose({
      entityTypeKey: 'feature',
      operation: 'create',
      patch: {
        key: 'dish_cost',
        enabled: true,
        block_type: 'calculation',
        block_key: 'cost_aggregation',
        params: { recipeId: fixtureA.recipe.id, targetQuantity: '20', targetUnit: 'serving' },
      },
      proposedBy: 'ai',
    })
    await tenantB.writer.propose({
      entityTypeKey: 'feature',
      operation: 'create',
      patch: {
        key: 'dish_cost',
        enabled: true,
        block_type: 'calculation',
        block_key: 'cost_aggregation',
        params: { recipeId: fixtureB.recipe.id, targetQuantity: '20', targetUnit: 'serving' },
      },
      proposedBy: 'ai',
    })

    // Disable (and re-point the params of) tenant A's feature only.
    await tenantA.writer.propose({
      entityTypeKey: 'feature',
      operation: 'update',
      rowId: recordA.rowId,
      patch: { enabled: false },
      proposedBy: 'owner',
    })

    await expect(evaluateFeature(db, tenantA.tenantId, 'dish_cost')).rejects.toThrow(FeatureDisabledError)
    const stillOnB = (await evaluateFeature(db, tenantB.tenantId, 'dish_cost')) as { totalCost: string }
    expect(stillOnB.totalCost).toBe('13.340130254879044265')

    // Sanity: the underlying rows really are two separate tenant-scoped rows.
    const rowsA = await db.select().from(features).where(eq(features.tenantId, tenantA.tenantId))
    const rowsB = await db.select().from(features).where(eq(features.tenantId, tenantB.tenantId))
    expect(rowsA).toHaveLength(1)
    expect(rowsB).toHaveLength(1)
    expect(rowsA[0]?.id).not.toBe(rowsB[0]?.id)
  })

  test('evaluating an unknown feature key throws FeatureNotFoundError', async () => {
    const { tenantId } = await setUpTenant()
    await expect(evaluateFeature(db, tenantId, 'no_such_feature')).rejects.toThrow(FeatureNotFoundError)
  })

  test('a feature pointing at an unregistered block kind throws CalculationBlockError', async () => {
    const { tenantId, writer } = await setUpTenant()

    await writer.propose({
      entityTypeKey: 'feature',
      operation: 'create',
      patch: {
        key: 'mystery',
        enabled: true,
        block_type: 'calculation',
        block_key: 'not_a_real_block',
        params: {},
      },
      proposedBy: 'ai',
    })

    await expect(evaluateFeature(db, tenantId, 'mystery')).rejects.toThrow(CalculationBlockError)
  })
})
