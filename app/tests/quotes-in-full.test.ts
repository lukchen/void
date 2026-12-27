import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, test } from 'vitest'
import { loadPreferredQuote } from '../src/blocks/cost.js'
import { PackPriceError, pricePerUnitFromPack } from '../src/blocks/pack-price.js'
import { initialiseBusiness } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { ingredientCategories, quotes } from '../src/db/schema.js'
import { app } from '../src/index.js'
import { executeTool } from '../src/tools/execute.js'
import { Writer } from '../src/writer/service.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const email = `owner-${crypto.randomUUID()}@test.local`
  const password = 'correct horse battery staple'
  const { businessId: tenantId } = await initialiseBusiness(db, { businessName: 'Quotes', timezone: 'America/New_York', storeName: 'Main', ownerEmail: email, ownerPassword: password })
  const login = await app.request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
  const headers = { 'x-tenant-id': tenantId, cookie: /void_session=[^;]+/.exec(login.headers.get('set-cookie') ?? '')![0] }
  const list = async (path: string) => (await (await app.request(`/entities/${path}`, { headers })).json()) as { result: any[]; total: number }
  const catalog = new Catalog(db, tenantId)
  const ctx = { db, pool, tenantId, catalog, actorId: 'local-ai' }
  const call = (name: string, input: Record<string, unknown>) => executeTool(ctx, name, input) as Promise<any>
  await call('create_supplier', { name: 'US Foods' })
  const { rowId: ingredientId } = await call('create_ingredient', { name_zh: '牛腩', base_unit: 'lb' })
  const quote = (fields: Record<string, unknown>) => call('create_quote', { ingredient_id: '牛腩', supplier_id: 'US Foods', unit: 'lb', preferred: true, ...fields })
  const read = async (id: string) => (await db.select().from(quotes).where(and(eq(quotes.tenantId, tenantId), eq(quotes.id, id))))[0]!
  return { tenantId, catalog, call, list, quote, read, ingredientId }
}

describe('item 3.35 — pack prices', () => {
  test('"50 lb, $8.51" is 0.1702 per lb, exactly', () => {
    expect(pricePerUnitFromPack('8.51', '50')).toBe('0.1702')
    expect(() => pricePerUnitFromPack('8.51', '0')).toThrow(PackPriceError)
  })

  test('the per-unit price comes from the pack, on create and on every later change', async () => {
    const { tenantId, catalog, call, quote, read } = await setUp()
    const { rowId } = await quote({ pack_quantity: '50', pack_price: '8.51' })
    expect(await read(rowId)).toMatchObject({ pricePerUnit: '0.1702', packQuantity: '50', packPrice: '8.51' })

    // A price change waits for the owner, and carries the new unit price.
    const change = await call('update_quote', { id: rowId, pack_price: '9.00' })
    expect(change.status).toBe('pending')
    await new Writer(db, tenantId, catalog).approve(change.id, 'owner')
    expect((await read(rowId)).pricePerUnit).toBe('0.18')

    for (const price of ['0.20', '0.2']) await expect(call('update_quote', { id: rowId, price_per_unit: price })).rejects.toThrow('does not match the pack')
    await expect(call('update_quote', { id: rowId, pack_quantity: null })).resolves.toMatchObject({ status: 'pending' })
  })

  test('a rounded per-unit price is accepted and kept exact; a wrong one is refused', async () => {
    const { quote, read } = await setUp()
    const { rowId } = await quote({ pack_quantity: '50', pack_price: '8.51', price_per_unit: '0.17' })
    expect((await read(rowId)).pricePerUnit).toBe('0.1702')
    await expect(quote({ pack_quantity: '50', pack_price: '8.51', price_per_unit: '0.71' })).rejects.toThrow('0.1702')
    await expect(quote({ pack_price: '8.51', price_per_unit: '1' })).rejects.toThrow('pack_quantity')
    await expect(quote({})).rejects.toThrow('price_per_unit')
  })
})

describe('item 3.35 — fuller quotes', () => {
  test('"US Foods, Ibp Choice 120 Deckle Off, #6996065, $5.31/lb" is stored in full, with no date', async () => {
    const { quote, read } = await setUp()
    const { rowId } = await quote({ brand: 'Ibp', specification: 'Choice 120 Deckle Off', item_number: '6996065', price_per_unit: '5.31', minimum_order: '1 case', is_estimate: true, note: 'call first' })
    expect(await read(rowId)).toMatchObject({
      brand: 'Ibp', specification: 'Choice 120 Deckle Off', itemNumber: '6996065', pricePerUnit: '5.31', unit: 'lb', minimumOrder: '1 case', isEstimate: true, note: 'call first', quotedAt: null,
    })
  })

  test('a preferred quote of unknown date never beats a dated one; lists put it last', async () => {
    const { tenantId, quote, list, ingredientId } = await setUp()
    await quote({ price_per_unit: '5' })
    await quote({ price_per_unit: '6' })
    expect((await loadPreferredQuote(db, tenantId, ingredientId)).pricePerUnit).toBe('6')
    await quote({ price_per_unit: '4', quoted_at: '2026-01-01' })
    expect((await loadPreferredQuote(db, tenantId, ingredientId)).pricePerUnit).toBe('4')
    for (const order of ['asc', 'desc']) expect((await list(`quote?sort=quoted_at&order=${order}`)).result[0].pricePerUnit).toBe('4')
  })
})

describe('item 3.35 — ingredient categories', () => {
  test('none are preset; the list filters by one, or by having none, and shows names', async () => {
    const { tenantId, call, list } = await setUp()
    expect(await db.select().from(ingredientCategories).where(eq(ingredientCategories.tenantId, tenantId))).toEqual([])
    const category = await call('create_ingredient_category', { name_zh: '清洁用品', name_en: 'cleaning' })
    await call('create_ingredient', { name_zh: '洗洁精', base_unit: 'each', category_id: '清洁用品' })

    const cleaning = await list(`ingredient?category_id=${category.rowId}`)
    expect(cleaning.result.map((row) => row.nameZh)).toEqual(['洗洁精'])
    expect(cleaning.result[0].names).toEqual({ category_id: '清洁用品 / cleaning' })
    expect((await list('ingredient?category_id=')).result.map((row) => row.nameZh)).toEqual(['牛腩'])
    expect((await call('search_ingredient', { category_id: null })).total).toBe(1)
  })
})
