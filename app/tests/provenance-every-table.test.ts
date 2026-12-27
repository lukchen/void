import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerStoreEntityType } from '../src/catalog/business-entities.js'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerProvenanceEntityTypes } from '../src/catalog/provenance-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { businesses } from '../src/db/business-schema.js'
import { db, pool } from '../src/db/client.js'
import { Provenance } from '../src/provenance/service.js'
import { changeRecords } from '../src/db/writer-schema.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'
import type { BatchRowResult } from '../src/tools/batch.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  await db.insert(businesses).values({ id: tenantId, name: 'Test Co', timezone: 'America/New_York' })
  const catalog = new Catalog(db, tenantId)
  await registerCoreEntityTypes(catalog)
  await registerStoreEntityType(catalog)
  await registerProvenanceEntityTypes(catalog)
  const ctx: ToolContext = { db, pool, tenantId, catalog }
  return { tenantId, ctx }
}

// A row's own provenance_id (set by batch_create, item 3.8) lives on its
// change_records.patch, regardless of whether the write ended up
// 'approved' (the physical row has it too) or 'pending' (dish_price's
// createRiskTier is 'confirm' — the row doesn't exist yet, but the
// change record's patch always does).
async function provenanceIdOf(tenantId: string, entityTypeKey: string, rowId: string): Promise<string> {
  const [record] = await db
    .select()
    .from(changeRecords)
    .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.entityTypeKey, entityTypeKey), eq(changeRecords.rowId, rowId)))
  const provenanceId = (record?.patch as Record<string, unknown> | undefined)?.provenance_id
  if (typeof provenanceId !== 'string') throw new Error(`no provenance_id on ${entityTypeKey} ${rowId}`)
  return provenanceId
}

describe('item 3.8 — provenance on every core table', () => {
  test('batch_create attributes a row to a raw file, per table (the 8 original core tables, plus store/order_line/dish_price)', async () => {
    const { tenantId, ctx } = await setUpTenant()
    const provenance = new Provenance(db, tenantId)
    const rawFile = await provenance.storeRawFile({
      kind: 'platform_report',
      originalName: 'everything.csv',
      mimeType: 'text/csv',
      content: Buffer.from('irrelevant for this test'),
    })

    async function batchOne(entityTypeKey: string, rows: Record<string, unknown>[]): Promise<BatchRowResult> {
      const results = (await executeTool(ctx, 'batch_create', {
        entity_type_key: entityTypeKey,
        raw_file_id: rawFile.id,
        rows,
      })) as BatchRowResult[]
      expect(results).toHaveLength(rows.length)
      for (const r of results) expect(r.status).not.toBe('error')
      return results[0]!
    }

    const ingredient = await batchOne('ingredient', [{ name_zh: '盐', name_en: 'salt', base_unit: 'g' }])
    const supplier = await batchOne('supplier', [{ name: 'Acme Supply' }])
    const recipe = await batchOne('recipe', [{ name_zh: '测试配方', yield_qty: '1', yield_unit: 'serving' }])
    const recipeLine = await batchOne('recipe_line', [
      { recipe_id: recipe.rowId, ingredient_id: ingredient.rowId, quantity: '10', unit: 'g' },
    ])
    const dish = await batchOne('dish', [{ name_zh: '测试菜', recipe_id: recipe.rowId }])
    const channel = await batchOne('channel', [{ key: 'pickup' }])
    const dishPrice = await batchOne('dish_price', [
      { dish_id: dish.rowId, channel_id: channel.rowId, price: '9.99', effective_at: new Date().toISOString() },
    ])
    const order = await batchOne('order', [{ channel_id: channel.rowId, ordered_at: new Date().toISOString() }])
    const orderLine = await batchOne('order_line', [{ order_id: order.rowId, quantity: '1', unit_price: '9.99', line_total: '9.99' }])
    const expense = await batchOne('expense', [{ category: 'rent', amount: '100.00', incurred_at: new Date().toISOString() }])
    const store = await batchOne('store', [{ name: 'Main', timezone: 'America/New_York' }])
    // supplier isn't used by anything else below, silence the unused warning via a trivial assertion.
    expect(supplier.rowId).toBeTruthy()

    for (const [entityTypeKey, row] of [
      ['ingredient', ingredient],
      ['recipe', recipe],
      ['recipe_line', recipeLine],
      ['dish', dish],
      ['channel', channel],
      ['dish_price', dishPrice],
      ['order', order],
      ['order_line', orderLine],
      ['expense', expense],
      ['store', store],
      ['supplier', supplier],
    ] as [string, BatchRowResult][]) {
      const provenanceId = await provenanceIdOf(tenantId, entityTypeKey, row.rowId!)
      const resolved = await provenance.resolve(provenanceId)
      expect(resolved.source).toBe('raw_file')
      expect(resolved.rawFile?.id).toBe(rawFile.id)
      expect(resolved.locator).toBeUndefined()
    }
  })

  test('a hand-typed supplier resolves to the person and time', async () => {
    const { tenantId, ctx } = await setUpTenant()
    const provenance = new Provenance(db, tenantId)

    const before = Date.now()
    const result = (await executeTool(ctx, 'create_supplier', {
      name: 'Hand Typed Supplier',
      __entered_by__: 'alice@noodlefan.local',
      __full_result__: true,
    })) as { status: string; rowId: string; proposedBy: string }
    expect(result.status).toBe('approved')
    expect(result.proposedBy).toBe('alice@noodlefan.local')

    const provenanceId = await provenanceIdOf(tenantId, 'supplier', result.rowId)
    const resolved = await provenance.resolve(provenanceId)
    expect(resolved.source).toBe('manual')
    expect(resolved.enteredBy).toBe('alice@noodlefan.local')
    // Allow for clock skew between this process and the database server
    // rather than asserting strict ordering across two clocks.
    expect(Math.abs(resolved.enteredAt.getTime() - before)).toBeLessThan(60_000)
  })

  test('__entered_by__ is ignored once a row already sets its own provenance_id', async () => {
    const { tenantId, ctx } = await setUpTenant()
    const provenance = new Provenance(db, tenantId)
    const existing = await provenance.recordManual({ enteredBy: 'bob@noodlefan.local' })

    const result = (await executeTool(ctx, 'create_supplier', {
      name: 'Already Attributed',
      provenance_id: existing.id,
      __entered_by__: 'someone-else@noodlefan.local',
    })) as { rowId: string }

    const provenanceId = await provenanceIdOf(tenantId, 'supplier', result.rowId)
    expect(provenanceId).toBe(existing.id)
  })
})
