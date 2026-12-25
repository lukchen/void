import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerOutputEntityType } from '../src/catalog/output-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { ingredients, quotes, recipeLines, recipes, suppliers } from '../src/db/schema.js'
import { loadOutput, OutputError, renderOutput } from '../src/outputs/service.js'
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
  await registerOutputEntityType(catalog)
  const writer = new Writer(db, tenantId, catalog)
  return { tenantId, writer }
}

// 招牌江西炒年糕 (the backlog item's own acceptance example) through its
// 江西腌萝卜 sub-recipe — the same fixture shape as
// tests/recipe-expansion.test.ts's canonical one, with quotes added (not
// priced there; that test only covers expansion, not cost) so 2.4's cost
// block has a preferred quote for all six raw ingredients. Prices are
// fixed, chosen for this test — NoodleFan's real seed only prices five of
// these six ingredients (see plan/backlog.md's Unsorted section) — not a
// copy of real invoice data.
async function buildFriedRiceCake(tenantId: string) {
  const [riceCake, daikon, water, rockSugar, salt, vinegar] = await db
    .insert(ingredients)
    .values([
      { tenantId, nameZh: '年糕', nameEn: 'rice cake', baseUnit: 'g' },
      { tenantId, nameZh: '白萝卜', nameEn: 'daikon radish', baseUnit: 'g' },
      { tenantId, nameZh: '水', nameEn: 'water', baseUnit: 'g' },
      { tenantId, nameZh: '冰糖', nameEn: 'rock sugar', baseUnit: 'g' },
      { tenantId, nameZh: '盐', nameEn: 'salt', baseUnit: 'g' },
      { tenantId, nameZh: '白醋', nameEn: 'white vinegar', baseUnit: 'g' },
    ])
    .returning()
  const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Test Supplier' }).returning()

  const quotedAt = new Date('2026-12-01T00:00:00Z')
  await db.insert(quotes).values([
    { tenantId, ingredientId: riceCake!.id, supplierId: supplier!.id, pricePerUnit: '0.0024', unit: 'g', preferred: true, quotedAt },
    { tenantId, ingredientId: daikon!.id, supplierId: supplier!.id, pricePerUnit: '0.0014', unit: 'g', preferred: true, quotedAt },
    { tenantId, ingredientId: water!.id, supplierId: supplier!.id, pricePerUnit: '0.0001', unit: 'g', preferred: true, quotedAt },
    { tenantId, ingredientId: rockSugar!.id, supplierId: supplier!.id, pricePerUnit: '0.006', unit: 'g', preferred: true, quotedAt },
    { tenantId, ingredientId: salt!.id, supplierId: supplier!.id, pricePerUnit: '0.002', unit: 'g', preferred: true, quotedAt },
    { tenantId, ingredientId: vinegar!.id, supplierId: supplier!.id, pricePerUnit: '0.003', unit: 'g', preferred: true, quotedAt },
  ])

  const [pickledRadish] = await db.insert(recipes).values({ tenantId, nameZh: '江西腌萝卜', nameEn: 'Jiangxi pickled radish', yieldQty: '6500', yieldUnit: 'g' }).returning()
  await db.insert(recipeLines).values([
    { tenantId, recipeId: pickledRadish!.id, ingredientId: daikon!.id, quantity: '6500', unit: 'g' },
    { tenantId, recipeId: pickledRadish!.id, ingredientId: water!.id, quantity: '4875', unit: 'g' },
    { tenantId, recipeId: pickledRadish!.id, ingredientId: rockSugar!.id, quantity: '780', unit: 'g' },
    { tenantId, recipeId: pickledRadish!.id, ingredientId: salt!.id, quantity: '195', unit: 'g' },
    { tenantId, recipeId: pickledRadish!.id, ingredientId: vinegar!.id, quantity: '1950', unit: 'g' },
  ])

  const [friedRiceCake] = await db
    .insert(recipes)
    .values({ tenantId, nameZh: '招牌江西炒年糕', nameEn: 'signature Jiangxi stir-fried rice cake', yieldQty: '1', yieldUnit: 'serving' })
    .returning()
  await db.insert(recipeLines).values([
    { tenantId, recipeId: friedRiceCake!.id, ingredientId: riceCake!.id, quantity: '300', unit: 'g' },
    { tenantId, recipeId: friedRiceCake!.id, subRecipeId: pickledRadish!.id, quantity: '200', unit: 'g' },
  ])

  return friedRiceCake!
}

describe('Output block v1 (item 2.9): purchase-order-line rendering', () => {
  test('rendering a 招牌江西炒年糕 purchase-order-line Output against its current cost (2.4) produces the expected text, byte for byte', async () => {
    const { tenantId, writer } = await setUpTenant()
    const recipe = await buildFriedRiceCake(tenantId)

    await writer.propose({
      entityTypeKey: 'output',
      operation: 'create',
      patch: {
        key: 'purchase_order_line',
        template: '采购单：{{name_zh}} {{quantity}} {{unit}}，成本 ¥{{cost}}',
        calculations: [{ block_key: 'cost_aggregation', output_key: 'cost', result_field: 'totalCost' }],
      },
      proposedBy: 'ai',
    })

    const rendered = await renderOutput(db, tenantId, 'purchase_order_line', {
      name_zh: '招牌江西炒年糕',
      quantity: '1',
      unit: 'serving',
      recipeId: recipe.id,
      targetQuantity: '1',
      targetUnit: 'serving',
    })

    expect(rendered).toBe('采购单：招牌江西炒年糕 1 serving，成本 ¥1.351')
  })

  test('rendering the same Output against the same inputs twice produces byte-identical text (deterministic)', async () => {
    const { tenantId, writer } = await setUpTenant()
    const recipe = await buildFriedRiceCake(tenantId)

    await writer.propose({
      entityTypeKey: 'output',
      operation: 'create',
      patch: {
        key: 'purchase_order_line',
        template: '采购单：{{name_zh}} {{quantity}} {{unit}}，成本 ¥{{cost}}',
        calculations: [{ block_key: 'cost_aggregation', output_key: 'cost', result_field: 'totalCost' }],
      },
      proposedBy: 'ai',
    })

    const values = { name_zh: '招牌江西炒年糕', quantity: '1', unit: 'serving', recipeId: recipe.id, targetQuantity: '1', targetUnit: 'serving' }
    const first = await renderOutput(db, tenantId, 'purchase_order_line', values)
    const second = await renderOutput(db, tenantId, 'purchase_order_line', values)
    expect(first).toBe(second)
  })

  test('a template with no calculations renders from the caller\'s values alone', async () => {
    const { tenantId, writer } = await setUpTenant()
    await writer.propose({
      entityTypeKey: 'output',
      operation: 'create',
      patch: { key: 'daily_summary', template: '{{date}} 营业额 ¥{{revenue}}' },
      proposedBy: 'ai',
    })

    const rendered = await renderOutput(db, tenantId, 'daily_summary', { date: '2026-12-25', revenue: '4820.00' })
    expect(rendered).toBe('2026-12-25 营业额 ¥4820.00')
  })

  test('a template placeholder with no matching value throws OutputError rather than rendering silently', async () => {
    const { tenantId, writer } = await setUpTenant()
    await writer.propose({
      entityTypeKey: 'output',
      operation: 'create',
      patch: { key: 'missing_value', template: '{{greeting}}, {{name}}' },
      proposedBy: 'ai',
    })

    await expect(renderOutput(db, tenantId, 'missing_value', { greeting: 'hello' })).rejects.toThrow(OutputError)
  })

  test('rendering an unknown output key throws OutputError', async () => {
    const { tenantId } = await setUpTenant()
    await expect(renderOutput(db, tenantId, 'no_such_output', {})).rejects.toThrow(OutputError)
    await expect(loadOutput(db, tenantId, 'no_such_output')).rejects.toThrow(OutputError)
  })
})
