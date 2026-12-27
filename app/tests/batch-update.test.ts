import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, test } from 'vitest'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords, ingredients, provenance, quotes } from '../src/db/schema.js'
import { getImportFileDetail, getImportFiles } from '../src/import/service.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'
import { FIXED_TOOL_DEFINITIONS } from '../src/tools/fixed.js'
import { Writer } from '../src/writer/service.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const { businessId: tenantId } = await createBusinessWithFirstStore(db, { businessName: 'Batch update', storeName: 'Main', timezone: 'America/New_York' })
  const catalog = new Catalog(db, tenantId)
  const ctx: ToolContext = { db, pool, tenantId, catalog, actorId: 'test-ai' }
  const call = (name: string, input: Record<string, unknown> = {}) => executeTool(ctx, name, input) as Promise<any>
  const update = (entity_type_key: string, rows: Record<string, unknown>[], more: Record<string, unknown> = {}) => call('batch_update', { entity_type_key, rows, ...more })
  const ingredientsNow = async () => new Map((await db.select().from(ingredients).where(eq(ingredients.tenantId, tenantId))).map((row) => [row.nameZh, row]))
  return { tenantId, call, update, ingredientsNow, writer: new Writer(db, tenantId, catalog) }
}

const NAMES = Array.from({ length: 80 }, (_, i) => `原料${i + 1}`)

async function withQuotes() {
  const env = await setUp()
  await env.call('create_records', {
    groups: [
      { entity_type_key: 'ingredient', rows: [{ name_zh: '牛腩', name_en: 'beef brisket', base_unit: 'g' }, { name_zh: '盐', base_unit: 'g' }] },
      { entity_type_key: 'supplier', rows: [{ name: '联发' }, { name: 'foodpak' }] },
      {
        entity_type_key: 'quote',
        rows: [
          { ingredient_id: '牛腩', supplier_id: '联发', price_per_unit: '5.31', unit: 'lb' },
          { ingredient_id: '牛腩', supplier_id: 'foodpak', price_per_unit: '4.80', unit: 'lb' },
          { ingredient_id: '牛腩', supplier_id: 'foodpak', price_per_unit: '5.10', unit: 'lb' },
        ],
      },
    ],
  })
  const brands = async () =>
    Object.fromEntries((await db.select().from(quotes).where(eq(quotes.tenantId, env.tenantId))).map((quote) => [quote.pricePerUnit, quote.brand]))
  return { ...env, brands }
}

describe('item 3.40 — many rows changed in one call', () => {
  test('80 ingredients get a category by name; the one whose allergens also change waits alone; undoing one leaves the rest', async () => {
    const { tenantId, call, update, ingredientsNow, writer } = await setUp()
    await call('batch_create', { entity_type_key: 'ingredient', rows: NAMES.map((name_zh) => ({ name_zh, base_unit: 'g' })) })
    const category = await call('create_ingredient_category', { name_zh: '干货' })

    const result = await update(
      'ingredient',
      NAMES.map((name, i) => ({ id: name, category_id: '干货', ...(i === 7 ? { allergens: ['soy'] } : {}) })),
    )
    expect(result).toMatchObject({ changed: 79, pending: 1, failed: 0 })
    expect(result.rows[7]).toMatchObject({ index: 7, status: 'pending' })

    const after = await ingredientsNow()
    expect([...after.values()].filter((row) => row.categoryId === category.rowId)).toHaveLength(79)
    expect(after.get('原料8')).toMatchObject({ categoryId: null })
    const waiting = await db.select().from(changeRecords).where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending')))
    expect(waiting.map((record) => record.rowId)).toEqual([after.get('原料8')!.id])

    await writer.undo(result.rows[2].changeId, 'owner')
    const undone = await ingredientsNow()
    expect(undone.get('原料3')!.categoryId).toBeNull()
    expect([...undone.values()].filter((row) => row.categoryId === category.rowId)).toHaveLength(78)
  })

  test('a bad row is reported, leaves nothing behind, and the others still go through', async () => {
    const { tenantId, call, update, ingredientsNow } = await setUp()
    await call('batch_create', { entity_type_key: 'ingredient', rows: [{ name_zh: '盐', base_unit: 'g' }, { name_zh: '糖', base_unit: 'g' }, { name_zh: '辣椒', name_en: 'a', base_unit: 'g' }, { name_zh: '辣椒', name_en: 'b', base_unit: 'g' }] })
    const sources = async () => (await db.select().from(provenance).where(eq(provenance.tenantId, tenantId))).length
    const before = await sources()
    const result = await update(
      'ingredient',
      [
        { id: '盐', base_unit: 'kg' },
        { id: '白盐巴', base_unit: 'kg' },
        { id: '辣椒', base_unit: 'kg' },
        { id: '糖', colour: 'white' },
        { id: '糖', category_id: '没有的分类' },
        { id: '糖' },
        { base_unit: 'kg' },
        { id: '盐', name_en: 'salt' },
        { id: '糖', base_unit: null },
      ],
      { source_link: { title: '表', url: 'https://example.com/sheet' } },
    )
    expect(result).toMatchObject({ changed: 1, failed: 8 })
    const errors = result.rows.map((row: { error?: string }) => row.error ?? '')
    expect(errors[1]).toContain('no ingredient is named "白盐巴"')
    expect(errors[2]).toContain('matches 2 ingredient rows')
    expect(errors[3]).toContain('"colour" is not a field')
    expect(errors[4]).toContain('没有的分类')
    expect(errors[5]).toContain('nothing to change')
    expect(errors[6]).toContain('"id"')
    expect(errors[7]).toContain('row 1')
    expect((await ingredientsNow()).get('盐')).toMatchObject({ baseUnit: 'kg', nameEn: null })
    // Only the row that went through has a source recorded.
    expect(await sources()).toBe(before + 1)
  })

  test('a name is looked up before anything in the call changes, so rows can be renamed', async () => {
    const { call, update, ingredientsNow } = await setUp()
    await call('batch_create', { entity_type_key: 'ingredient', rows: [{ name_zh: '甲', base_unit: 'g' }, { name_zh: '乙', base_unit: 'ml' }] })
    expect(await update('ingredient', [{ id: '甲', name_zh: '乙' }, { id: '乙', name_zh: '甲' }])).toMatchObject({ changed: 2 })
    const after = await ingredientsNow()
    expect([after.get('乙')!.baseUnit, after.get('甲')!.baseUnit]).toEqual(['g', 'ml'])
  })

  test('a quote is found by ingredient and supplier, and by price where one supplier has several', async () => {
    const { update, brands } = await withQuotes()
    const result = await update('quote', [
      { id: { ingredient_id: 'beef brisket', supplier_id: '联发' }, brand: 'A' },
      { id: { ingredient_id: '牛腩', supplier_id: 'foodpak' }, brand: 'B' },
      { id: { ingredient_id: '牛腩', supplier_id: 'foodpak', price_per_unit: '5.1' }, brand: 'C' },
      { id: { ingredient_id: '盐', supplier_id: '联发' }, brand: 'D' },
      { id: '牛腩', brand: 'E' },
    ])
    expect(result).toMatchObject({ changed: 2, pending: 0, failed: 3 })
    expect(await brands()).toEqual({ '5.31': 'A', '4.80': null, '5.10': 'C' })
    expect(result.rows[1].error).toContain('2 quote rows')
    expect(result.rows[1].error).toMatch(/price_per_unit: 4\.80.*price_per_unit: 5\.10|price_per_unit: 5\.10.*price_per_unit: 4\.80/)
    expect(result.rows[3].error).toContain('no quote')
    expect(result.rows[4].error).toContain('ingredient_id')
  })

  test('a pack size waits for confirmation exactly as it does in update_quote', async () => {
    const { call, update } = await withQuotes()
    const { rows } = await call('search_quote')
    const single = await call('update_quote', { id: rows[0].id, pack_quantity: '40' })
    const batch = await update('quote', [{ id: rows[1].id, pack_quantity: '40' }])
    expect(batch.rows[0]).toMatchObject({ status: single.status, riskReasons: single.riskReasons })
    expect(single.status).toBe('pending')
  })

  test('the same fields identify any other nameless row, such as a recipe line', async () => {
    const { call, update } = await withQuotes()
    await call('create_records', {
      groups: [
        { entity_type_key: 'recipe', rows: [{ name_zh: '汤', yield_qty: '1', yield_unit: 'pot' }] },
        { entity_type_key: 'recipe_line', rows: [{ recipe_id: '汤', ingredient_id: '牛腩', quantity: '500', unit: 'g' }] },
      ],
    })
    expect(await update('recipe_line', [{ id: { recipe_id: '汤', ingredient_id: '牛腩' }, quantity: '450' }])).toMatchObject({ changed: 1 })
    expect((await call('search_recipe_line')).rows[0].quantity).toBe('450')
  })

  test("another business's row cannot be changed, by id or by fields", async () => {
    const other = await withQuotes()
    const { update } = await setUp()
    const [theirs] = await db.select().from(quotes).where(eq(quotes.tenantId, other.tenantId))
    const result = await update('quote', [{ id: theirs!.id, brand: 'X' }, { id: { price_per_unit: '5.31' }, brand: 'X' }])
    expect(result).toMatchObject({ changed: 0, failed: 2 })
    expect(Object.values(await other.brands())).toEqual([null, null, null])
  })

  test('retrying with the same keys changes nothing twice', async () => {
    const { tenantId, call, update } = await setUp()
    await call('create_ingredient', { name_zh: '盐', base_unit: 'g' })
    const rows = [{ id: '盐', name_zh: '海盐', __idempotency_key__: 'k1' }]
    const first = await update('ingredient', rows)
    const again = await update('ingredient', [{ ...rows[0], id: first.rows[0].rowId }])
    expect(again.rows[0]).toEqual(first.rows[0])
    const updates = await db.select().from(changeRecords).where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.operation, 'update')))
    expect(updates).toHaveLength(1)
  })

  test('the Import page shows updates from a source, with what became of each', async () => {
    const { tenantId, call, update, writer } = await setUp()
    const source = { source_link: { title: '分类表', url: 'https://example.com/categories' } }
    await call('batch_create', { entity_type_key: 'ingredient', rows: [{ name_zh: '盐', base_unit: 'g' }, { name_zh: '酱油', base_unit: 'ml', __low_confidence__: true }, { name_zh: '糖', base_unit: 'g' }], ...source })
    const result = await update('ingredient', [{ id: '盐', name_en: 'salt', __source_location__: 'row 2' }, { id: '糖', allergens: ['soy'] }, { id: '没有', name_en: 'x' }], source)
    const [file] = await getImportFiles(db, tenantId)
    expect(file).toMatchObject({ totalRows: 6, pendingCount: 2, failedCount: 1 })

    const rowsOf = async () => (await getImportFileDetail(db, tenantId, file!.id))!.rows.filter((row) => row.operation === 'update')
    expect((await rowsOf()).map((row) => row.outcome)).toEqual(['entered', 'pending', 'failed'])
    // 糖 was created long ago: only the decision on this change counts.
    await writer.reject(result.rows[1].changeId, 'owner')
    expect((await rowsOf()).map((row) => row.outcome)).toEqual(['entered', 'failed', 'failed'])
    expect((await getImportFileDetail(db, tenantId, file!.id))!.rows.filter((row) => row.operation === 'create')).toHaveLength(3)
  })

  test('it is offered to every connected AI', () => {
    expect(FIXED_TOOL_DEFINITIONS.map((tool) => tool.name)).toContain('batch_update')
  })
})
