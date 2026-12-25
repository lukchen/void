import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  type ConversionEdge,
  UnitConversionError,
  convert,
  convertUnit,
  loadConversionEdges,
  registerUnitConversion,
} from '../src/blocks/unit-conversion.js'
import { db, pool } from '../src/db/client.js'
import { ingredients } from '../src/db/schema.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

// 1 lb = 453.59237 g exactly, by definition of the international pound.
const LB_TO_G: ConversionEdge = { fromUnit: 'lb', toUnit: 'g', factor: '453.59237', ingredientId: null }
const G_TO_KG: ConversionEdge = { fromUnit: 'g', toUnit: 'kg', factor: '0.001', ingredientId: null }

describe('convertUnit (pure algorithm, no DB)', () => {
  test('same unit returns the amount unchanged', () => {
    expect(convertUnit('2000', 'g', 'g', [])).toBe('2000')
  })

  test('direct conversion: 2000 g of 五花肉 into lb, matching a hand calculation', () => {
    const result = convertUnit('2000', 'g', 'lb', [LB_TO_G])
    expect(result).toBe('4.4092452436975516144')
  })

  test('reciprocal of a registered conversion: lb -> g works even though only lb->g was registered', () => {
    expect(convertUnit('1', 'lb', 'g', [LB_TO_G])).toBe('453.59237')
  })

  test('chained conversion through an intermediate unit: lb -> g -> kg', () => {
    // Only lb->g and g->kg are registered; lb->kg must still resolve by
    // chaining, not by needing its own row.
    const result = convertUnit('1', 'lb', 'kg', [LB_TO_G, G_TO_KG])
    expect(result).toBe('0.45359237')
  })

  test('ingredient-specific density conversion applies only to that ingredient', () => {
    const sauceId = randomUUID()
    const otherId = randomUUID()
    const density: ConversionEdge = { fromUnit: 'ml', toUnit: 'g', factor: '1.15', ingredientId: sauceId }

    expect(convertUnit('100', 'ml', 'g', [density], sauceId)).toBe('115')
    expect(() => convertUnit('100', 'ml', 'g', [density], otherId)).toThrow(UnitConversionError)
    expect(() => convertUnit('100', 'ml', 'g', [density], null)).toThrow(UnitConversionError)
  })

  test('ingredient-specific pack-size conversion: a case of 24 cans into per-can', () => {
    const cokeId = randomUUID()
    const packSize: ConversionEdge = { fromUnit: 'case', toUnit: 'can', factor: '24', ingredientId: cokeId }

    expect(convertUnit('2', 'case', 'can', [packSize], cokeId)).toBe('48')
    expect(convertUnit('24', 'can', 'case', [packSize], cokeId)).toBe('1')
  })

  test('no registered path throws UnitConversionError', () => {
    expect(() => convertUnit('1', 'lb', 'ml', [LB_TO_G])).toThrow(UnitConversionError)
  })

  test('rejects a non-decimal amount (rule 1: no floats, no scientific notation)', () => {
    expect(() => convertUnit('3.46e2', 'g', 'g', [])).toThrow()
    expect(() => convertUnit('abc', 'g', 'g', [])).toThrow()
  })
})

describe('unit conversion against the catalog (DB-backed)', () => {
  async function insertIngredient(tenantId: string, baseUnit: string) {
    const [row] = await db.insert(ingredients).values({ tenantId, nameZh: '测试', baseUnit }).returning()
    if (!row) throw new Error('insert failed')
    return row
  }

  test('registering a conversion is an insert, not a migration, and convert() reads it straight back', async () => {
    const tenantId = randomUUID()

    await registerUnitConversion(db, tenantId, { fromUnit: 'lb', toUnit: 'g', factor: '453.59237' })

    const result = await convert(db, tenantId, '2000', 'g', 'lb')
    expect(result).toBe('4.4092452436975516144')
  })

  test('an ingredient-specific density registered for one tenant/ingredient does not leak to another ingredient', async () => {
    const tenantId = randomUUID()
    const soySauce = await insertIngredient(tenantId, 'ml')
    const otherIngredient = await insertIngredient(tenantId, 'ml')

    await registerUnitConversion(db, tenantId, {
      fromUnit: 'ml',
      toUnit: 'g',
      factor: '1.15',
      ingredientId: soySauce.id,
      description: { en: 'soy sauce density' },
    })

    const edges = await loadConversionEdges(db, tenantId)
    await expect(convert(db, tenantId, '300', 'ml', 'g', soySauce.id)).resolves.toBe('345')
    expect(() => convertUnit('300', 'ml', 'g', edges, otherIngredient.id)).toThrow(UnitConversionError)
  })

  test('registering the same unit pair twice for the same tenant/ingredient is rejected (catalog_unit_conversions_tenant_pair)', async () => {
    const tenantId = randomUUID()
    await registerUnitConversion(db, tenantId, { fromUnit: 'gal', toUnit: 'ml', factor: '3785.411784' })
    await expect(
      registerUnitConversion(db, tenantId, { fromUnit: 'gal', toUnit: 'ml', factor: '3785.411784' }),
    ).rejects.toThrow()
  })
})
