import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, test } from 'vitest'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords, ingredients, provenance as provenanceTable, recipeLines, recipes } from '../src/db/schema.js'
import { Provenance } from '../src/provenance/service.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const { businessId: tenantId } = await createBusinessWithFirstStore(db, { businessName: 'Records', storeName: 'Main', timezone: 'America/New_York' })
  const ctx: ToolContext = { db, pool, tenantId, catalog: new Catalog(db, tenantId), actorId: 'test-ai' }
  const call = (name: string, input: Record<string, unknown> = {}) => executeTool(ctx, name, input) as Promise<any>
  return { tenantId, call }
}

const NAMES = Array.from({ length: 15 }, (_, i) => `原料${i + 1}`)

describe('item 3.32 — related rows in one call', () => {
  test('a recipe with 15 ingredients and a sub-recipe goes in by name only, each line opening its document', async () => {
    const { tenantId, call } = await setUp()
    await call('batch_create', { entity_type_key: 'ingredient', rows: NAMES.map((name_zh) => ({ name_zh, base_unit: 'g' })) })
    await call('create_recipe', { name_zh: '高汤', yield_qty: '1000', yield_unit: 'g' })

    const result = await call('create_records', {
      source_link: { title: '牛肉面配方', url: 'https://docs.google.com/document/d/abc' },
      groups: [
        {
          entity_type_key: 'recipe_line',
          rows: [
            ...NAMES.map((name, i) => ({ recipe_id: '牛肉面', ingredient_id: name, quantity: String(i + 1), unit: 'g', __source_location__: `section 1, line ${i + 1}` })),
            { recipe_id: '牛肉面', sub_recipe_id: '高汤', quantity: '300', unit: 'g' },
          ],
        },
        { entity_type_key: 'recipe', rows: [{ name_zh: '牛肉面', yield_qty: '1', yield_unit: 'bowl' }] },
      ],
    })
    expect(result).toMatchObject({ created: 17, pending: 0, failed: 0 })

    const [recipe] = await db.select().from(recipes).where(and(eq(recipes.tenantId, tenantId), eq(recipes.nameZh, '牛肉面')))
    const lines = await db.select().from(recipeLines).where(eq(recipeLines.recipeId, recipe!.id))
    expect(lines).toHaveLength(16)
    const provenance = new Provenance(db, tenantId)
    const third = lines.find((line) => line.quantity === '3')!
    expect(await provenance.resolve(third.provenanceId!)).toMatchObject({
      rawFile: { originalName: '牛肉面配方', url: 'https://docs.google.com/document/d/abc', content: null },
      locator: 'section 1, line 3',
    })

    // The same link again is the same source, not a second copy.
    await call('batch_create', { entity_type_key: 'supplier', source_link: { title: 'x', url: 'https://docs.google.com/document/d/abc' }, rows: [{ name: 'S' }] })
    expect((await call('search_raw_file')).total).toBe(1)
  })

  test('all or nothing: one bad row leaves nothing behind, and every problem is listed', async () => {
    const { tenantId, call } = await setUp()
    await call('batch_create', { entity_type_key: 'ingredient', rows: [{ name_zh: '盐', base_unit: 'g' }] })
    const provenanceBefore = await db.select().from(provenanceTable).where(eq(provenanceTable.tenantId, tenantId))
    const result = await call('create_records', {
      source_link: { title: 'doc', url: 'https://example.com/a' },
      groups: [
        { entity_type_key: 'recipe', rows: [{ name_zh: '卤水', yield_qty: '1', yield_unit: 'pot' }] },
        {
          entity_type_key: 'recipe_line',
          rows: [
            { recipe_id: '卤水', ingredient_id: '盐', quantity: '5', unit: 'g' },
            { recipe_id: '卤水', ingredient_id: '食盐巴', quantity: '5', unit: 'g' },
            { recipe_id: '卤水', ingredient_id: '盐', quantity: 5, unit: 'g' },
          ],
        },
      ],
    })
    expect(result).toMatchObject({ created: 0, failed: 2, notCreated: 2 })
    expect(result.rows[2].error).toContain('no ingredient is named "食盐巴"')
    expect(result.rows[3].error).toContain('decimal string')
    expect(result.rows[0].rowId).toBeUndefined()
    expect(await db.select().from(recipes).where(eq(recipes.tenantId, tenantId))).toEqual([])
    expect(await db.select().from(provenanceTable).where(eq(provenanceTable.tenantId, tenantId))).toHaveLength(provenanceBefore.length)
    expect(await db.select().from(changeRecords).where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.entityTypeKey, 'recipe')))).toEqual([])
  })

  test('an ambiguous name is an error listing the candidates, whether they exist already or are in the same call', async () => {
    const { call } = await setUp()
    const [one, two] = await call('batch_create', { entity_type_key: 'ingredient', rows: [{ name_zh: '辣椒', base_unit: 'g' }, { name_zh: '辣椒', name_en: 'chili', base_unit: 'g' }] })
    const quote = { supplier_id: '丁记', price_per_unit: '1', unit: 'g', quoted_at: '2026-12-01' }
    const supplier = { entity_type_key: 'supplier', rows: [{ name: '丁记' }] }

    const ambiguous = await call('create_records', { groups: [supplier, { entity_type_key: 'quote', rows: [{ ...quote, ingredient_id: '辣椒' }] }] })
    expect(ambiguous.rows[1].error).toContain('matches 2 ingredient rows')
    expect(ambiguous.rows[1].error).toContain(one.rowId)
    expect(ambiguous.rows[1].error).toContain(two.rowId)

    const alsoNew = await call('create_records', {
      groups: [supplier, { entity_type_key: 'ingredient', rows: [{ name_en: 'chili', base_unit: 'g' }] }, { entity_type_key: 'quote', rows: [{ ...quote, ingredient_id: 'chili' }] }],
    })
    expect(alsoNew.rows[2].error).toContain('new, row 2')

    const byKey = await call('create_records', {
      groups: [supplier, { entity_type_key: 'ingredient', rows: [{ name_en: 'chili', base_unit: 'g', __key__: 'c' }] }, { entity_type_key: 'quote', rows: [{ ...quote, ingredient_id: '@c' }] }],
    })
    expect(byKey).toMatchObject({ created: 3, failed: 0 })
  })

  test('rows that refer to each other in a circle, or to the wrong type, are reported', async () => {
    const { call } = await setUp()
    const result = await call('create_records', {
      groups: [
        { entity_type_key: 'supplier', rows: [{ name: 'S', __key__: 's' }] },
        { entity_type_key: 'raw_file', rows: [
          { kind: 'link', original_name: 'a', mime_type: 'text/uri-list', url: 'https://a.example', __key__: 'a', supersedes_id: '@b' },
          { kind: 'link', original_name: 'b', mime_type: 'text/uri-list', url: 'https://b.example', __key__: 'b', supersedes_id: '@a' },
        ] },
        { entity_type_key: 'quote', rows: [{ ingredient_id: '@s', supplier_id: '@s', price_per_unit: '1', unit: 'g', quoted_at: '2026-12-01' }] },
      ],
    })
    expect(result.rows[1].error).toMatch(/refers to itself|which failed/)
    expect(result.rows[3].error).toContain('must point at a "ingredient"')
  })

  test('a row that refers to a pending one waits with it, and sending the call again creates nothing twice', async () => {
    const { tenantId, call } = await setUp()
    const input = {
      groups: [
        { entity_type_key: 'ingredient', rows: [{ name_zh: '不确定的菜', base_unit: 'g', __low_confidence__: true, __idempotency_key__: 'i1' }] },
        { entity_type_key: 'recipe', rows: [{ name_zh: '试菜', yield_qty: '1', yield_unit: 'bowl', __idempotency_key__: 'r1' }] },
        { entity_type_key: 'recipe_line', rows: [{ recipe_id: '试菜', ingredient_id: '不确定的菜', quantity: '1', unit: 'g', __idempotency_key__: 'l1' }] },
      ],
    }
    const first = await call('create_records', input)
    expect(first).toMatchObject({ created: 1, pending: 2, failed: 0 })
    const again = await call('create_records', input)
    expect(again.rows).toEqual(first.rows)
    expect(await db.select().from(changeRecords).where(eq(changeRecords.tenantId, tenantId))).toHaveLength(3)
    const [line] = (await call('list_changes', { entity_type_key: 'recipe_line' })) as any[]
    expect(line.riskReasons).toEqual(['refers_to_pending_row'])
  })

  test('batch_create still keeps the good rows, and records no made-up position', async () => {
    const { tenantId, call } = await setUp()
    const results = await call('batch_create', {
      entity_type_key: 'ingredient',
      source_link: { title: 'sheet', url: 'https://example.com/sheet' },
      rows: [{ name_zh: '姜', base_unit: 'g', __source_location__: 'sheet Quotes, row 12' }, { name_zh: '蒜', base_unit: 5 }, { name_zh: '葱', base_unit: 'g' }],
    })
    expect(results.map((r: any) => r.status)).toEqual(['approved', 'error', 'approved'])
    const stored = await db.select().from(ingredients).where(eq(ingredients.tenantId, tenantId))
    const provenance = new Provenance(db, tenantId)
    const locatorOf = async (name: string) => (await provenance.resolve(stored.find((r) => r.nameZh === name)!.provenanceId!)).locator
    expect(await locatorOf('姜')).toBe('sheet Quotes, row 12')
    expect(await locatorOf('葱')).toBeUndefined()
  })

  test('single create and update take names too, and answer briefly', async () => {
    const { call } = await setUp()
    await call('create_ingredient', { name_zh: '米', base_unit: 'g' })
    await call('create_supplier', { name: 'Ding Ho' })
    const quote = await call('create_quote', { ingredient_id: '米', supplier_id: 'ding ho', price_per_unit: '1', unit: 'g', quoted_at: '2026-12-01' })
    expect(Object.keys(quote).sort()).toEqual(['id', 'rowId', 'status'])
    const full = await call('create_supplier', { name: 'Full', __full_result__: true })
    expect(full.patch).toEqual({ name: 'Full' })
  })

  test('a link must be a web address', async () => {
    const { call } = await setUp()
    await expect(call('create_raw_file', { kind: 'link', original_name: 'x', mime_type: 'text/uri-list', url: 'javascript:alert(1)' })).rejects.toThrow('http')
    await expect(call('create_raw_file', { kind: 'photo', original_name: 'x', mime_type: 'image/png' })).rejects.toThrow('content')
  })
})
