import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerProvenanceEntityTypes } from '../src/catalog/provenance-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords, provenance as provenanceTable, quotes } from '../src/db/schema.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'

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
  await registerProvenanceEntityTypes(catalog)
  const ctx: ToolContext = { db, pool, tenantId, catalog }
  return { tenantId, ctx }
}

describe('batch ingestion (item 3.2)', () => {
  test('imports 50 ingredient rows in one call, each its own change record', async () => {
    const { ctx, tenantId } = await setUpTenant()

    const rows = Array.from({ length: 50 }, (_, i) => ({
      name_zh: `测试食材${i}`,
      name_en: `test ingredient ${i}`,
      base_unit: 'g',
    }))

    const results = (await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      rows,
    })) as any[]

    expect(results).toHaveLength(50)
    expect(results.every((r) => r.status === 'approved')).toBe(true)

    const recorded = await db.select().from(changeRecords).where(eq(changeRecords.tenantId, tenantId))
    expect(recorded).toHaveLength(50)
  })

  test('one bad row does not lose the other rows', async () => {
    const { ctx } = await setUpTenant()

    const rows: Record<string, unknown>[] = [
      { name_zh: '好食材1', name_en: 'good ingredient 1', base_unit: 'g' },
      { name_zh: '坏食材', not_a_real_field: 'this should fail' },
      { name_zh: '好食材2', name_en: 'good ingredient 2', base_unit: 'g' },
    ]

    const results = (await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      rows,
    })) as any[]

    expect(results).toHaveLength(3)
    expect(results[0].status).toBe('approved')
    expect(results[1].status).toBe('error')
    expect(typeof results[1].error).toBe('string')
    expect(results[2].status).toBe('approved')
  })

  test('respects each field\'s own catalog risk tier within the batch', async () => {
    const { ctx } = await setUpTenant()

    const recipe = (await executeTool(ctx, 'create_recipe', {
      name_zh: '批量测试配方',
      name_en: 'batch test recipe',
      yield_qty: '1',
      yield_unit: 'serving',
    })) as any

    const results = (await executeTool(ctx, 'batch_create', {
      entity_type_key: 'dish',
      rows: [
        { name_zh: '菜1', name_en: 'dish 1', recipe_id: recipe.rowId, price: '10.00' },
        { name_zh: '菜2', name_en: 'dish 2', recipe_id: recipe.rowId, price: '20.00' },
      ],
    })) as any[]

    // create_dish's own risk tier is 'auto' (only update_dish's price field
    // is 'confirm' — see tests/tools.test.ts) — both rows should auto-approve.
    expect(results.every((r) => r.status === 'approved')).toBe(true)
  })

  test('attributes every created row to the given raw_file_id via an auto-created provenance row', async () => {
    const { ctx } = await setUpTenant()

    const rawFile = (await executeTool(ctx, 'create_raw_file', {
      kind: 'supplier_quote_sheet',
      original_name: 'quotes.csv',
      mime_type: 'text/csv',
      content: Buffer.from('ingredient,supplier,price\n').toString('base64'),
      received_at: new Date().toISOString(),
    })) as any

    const ingredient = (await executeTool(ctx, 'create_ingredient', {
      name_zh: '鸡胸肉',
      name_en: 'chicken breast',
      base_unit: 'lb',
    })) as any
    const supplier = (await executeTool(ctx, 'create_supplier', { name: 'Sysco' })) as any

    const results = (await executeTool(ctx, 'batch_create', {
      entity_type_key: 'quote',
      raw_file_id: rawFile.rowId,
      rows: [
        {
          ingredient_id: ingredient.rowId,
          supplier_id: supplier.rowId,
          price_per_unit: '2.10',
          unit: 'lb',
          preferred: true,
          quoted_at: new Date().toISOString(),
        },
        {
          ingredient_id: ingredient.rowId,
          supplier_id: supplier.rowId,
          price_per_unit: '2.05',
          unit: 'lb',
          preferred: false,
          quoted_at: new Date().toISOString(),
        },
      ],
    })) as any[]

    expect(results.every((r) => r.status === 'approved')).toBe(true)

    for (const result of results) {
      const [storedQuote] = await db.select().from(quotes).where(eq(quotes.id, result.rowId!))
      expect(storedQuote?.provenanceId).toBeTruthy()
      const [storedProvenance] = await db
        .select()
        .from(provenanceTable)
        .where(eq(provenanceTable.id, storedQuote!.provenanceId!))
      expect(storedProvenance?.rawFileId).toBe(rawFile.rowId)
    }
  })

  test('a per-row __low_confidence__ flag only pends that row (item 3.4)', async () => {
    const { ctx } = await setUpTenant()

    const results = (await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      rows: [
        { name_zh: '确信1', name_en: 'confident 1', base_unit: 'g' },
        { name_zh: '不确定', name_en: 'uncertain', base_unit: 'g', __low_confidence__: true },
        { name_zh: '确信2', name_en: 'confident 2', base_unit: 'g' },
      ],
    })) as any[]

    expect(results[0].status).toBe('approved')
    expect(results[1].status).toBe('pending')
    expect(results[2].status).toBe('approved')
  })

  test('rejects a batch targeting a graph-layer entity type (not in writeRegistry)', async () => {
    const { ctx } = await setUpTenant()
    await ctx.catalog.registerEntityType({ key: 'equipment', name: { zh: '设备', en: 'equipment' } })

    await expect(
      executeTool(ctx, 'batch_create', { entity_type_key: 'equipment', rows: [{ name: 'x' }] }),
    ).rejects.toThrow()
  })

  // Item 3.16: a raw_file_id that doesn't exist (a stale id, a typo, a
  // different tenant's id) must surface as a clean tool error, not an
  // uncaught Postgres foreign-key violation (500).
  test('rejects a batch given an unknown raw_file_id with a clean error', async () => {
    const { ctx } = await setUpTenant()

    await expect(
      executeTool(ctx, 'batch_create', {
        entity_type_key: 'ingredient',
        raw_file_id: '00000000-0000-0000-0000-000000000000',
        rows: [{ name_zh: '食材', name_en: 'ingredient', base_unit: 'g' }],
      }),
    ).rejects.toThrow(/no raw_file/)
  })
})
