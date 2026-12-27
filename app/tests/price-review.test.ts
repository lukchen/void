import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, test } from 'vitest'
import type { PriceReview } from '../src/blocks/price-review.js'
import { initialiseBusiness } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { dishPrices } from '../src/db/schema.js'
import { app } from '../src/index.js'
import { executeTool } from '../src/tools/execute.js'
import { API_PATHS } from '../web/vite.config.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const email = `owner-${randomUUID()}@test.local`
  const password = 'correct horse battery staple'
  const { businessId: tenantId } = await initialiseBusiness(db, { businessName: 'Prices', timezone: 'America/New_York', storeName: 'Main', ownerEmail: email, ownerPassword: password })
  const login = await app.request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
  const headers = { 'content-type': 'application/json', 'x-tenant-id': tenantId, cookie: /void_session=[^;]+/.exec(login.headers.get('set-cookie') ?? '')![0] }
  const post = (path: string, body: unknown = {}) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) })
  const review = async () => ((await (await app.request('/change-records/first-prices', { headers })).json()) as { result: PriceReview }).result
  const approve = async (ids: string[]) =>
    ((await (await post('/change-records/bulk-approve-first-prices', { ids, confirmed: true })).json()) as { results: { id: string; status: string; error?: string }[] }).results
  const ctx = { db, pool, tenantId, catalog: new Catalog(db, tenantId), actorId: 'local-ai' }
  const call = (name: string, input: Record<string, unknown>) => executeTool(ctx, name, input) as Promise<any>

  await call('create_records', {
    groups: [
      { entity_type_key: 'supplier', rows: [{ name: 'S' }] },
      { entity_type_key: 'ingredient', rows: [{ name_zh: '面', base_unit: 'g' }] },
      { entity_type_key: 'quote', rows: [{ ingredient_id: '面', supplier_id: 'S', price_per_unit: '0.03', unit: 'g', preferred: true, quoted_at: '2026-12-01' }] },
      { entity_type_key: 'recipe', rows: [{ name_zh: '面方', yield_qty: '1', yield_unit: 'bowl' }] },
      { entity_type_key: 'recipe_line', rows: [{ recipe_id: '面方', ingredient_id: '面', quantity: '100', unit: 'g' }] }, // costs 3.00
      { entity_type_key: 'channel', rows: ['A', 'B', 'C', 'D'].map((key) => ({ key, name_en: key })) },
      { entity_type_key: 'dish', rows: Array.from({ length: 8 }, (_, i) => ({ name_zh: `菜${i}`, recipe_id: '面方' })) },
    ],
  })
  const price = (dish: string, channel: string, value: string, extra = {}) => ({ dish_id: dish, channel_id: channel, price: value, effective_at: '2026-12-20', ...extra })
  return { tenantId, call, post, review, approve, price }
}

describe('item 3.33 — first prices reviewed together', () => {
  test('30 first prices are approved in one confirmed step; a later change to one still needs its own', async () => {
    const s = await setUp()
    const rows = Array.from({ length: 32 }, (_, i) => s.price(`菜${i % 8}`, 'ABCD'[Math.floor(i / 8)]!, '12.00')).slice(0, 30)
    const created = await s.call('batch_create', { entity_type_key: 'dish_price', rows })
    expect(created.every((r: any) => r.status === 'pending')).toBe(true)

    const review = await s.review()
    expect(review.columns.map((c) => c.channel).sort()).toEqual(['A', 'B', 'C', 'D'])
    const cells = review.rows.flatMap((r) => r.cells)
    expect(cells).toHaveLength(30)
    expect(cells.every((c) => c.warnings.length === 0)).toBe(true)
    const ids = cells.map((c) => c.changeId)

    expect((await s.post('/change-records/bulk-approve-first-prices', { ids })).status).toBe(400) // no explicit confirmation
    expect((await s.approve(ids)).every((r) => r.status === 'ok')).toBe(true)
    expect(await db.select().from(dishPrices).where(eq(dishPrices.tenantId, s.tenantId))).toHaveLength(30)

    const change = await s.call('create_dish_price', s.price('菜0', 'A', '13.00'))
    expect((await s.review()).rows).toEqual([])
    const [refused] = await s.approve([change.id])
    expect(refused).toMatchObject({ status: 'error', error: expect.stringContaining('approved individually') })
    const bulk = (await (await s.post('/change-records/bulk-approve', { ids: [change.id] })).json()) as any
    expect(bulk.results[0].status).toBe('error')
    expect((await s.post(`/change-records/${change.id}/approve`)).status).toBe(200)
  })

  test('flags a price below cost and one far from the same dish elsewhere', async () => {
    const s = await setUp()
    await s.call('batch_create', {
      entity_type_key: 'dish_price',
      rows: [s.price('菜0', 'A', '12'), s.price('菜0', 'B', '15.60'), s.price('菜0', 'C', '120'), s.price('菜1', 'A', '2.99'), s.price('菜2', 'A', '3.00')],
    })
    const { rows } = await s.review()
    const warnings = Object.fromEntries(rows.flatMap((r) => r.cells.map((c) => [`${r.name} ${c.price}`, c.warnings])))
    expect(warnings).toEqual({ '菜0 12': [], '菜0 15.60': [], '菜0 120': ['far_from_others'], '菜1 2.99': ['below_cost'], '菜2 3.00': [] })
    expect(rows[0]!.cost).toEqual({ amount: '3', complete: true })
  })

  test('two proposals for one place: only one can be the first, even approved at the same moment', async () => {
    const s = await setUp()
    const [one, two] = [await s.call('create_dish_price', s.price('菜0', 'A', '12')), await s.call('create_dish_price', s.price('菜0', 'A', '13'))]
    expect((await s.review()).rows[0]!.cells.every((c) => c.warnings.includes('proposed_twice'))).toBe(true)
    const outcomes = (await Promise.all([s.approve([one.id]), s.approve([two.id])])).flat().map((r) => r.status)
    expect(outcomes.sort()).toEqual(['error', 'ok'])
  })

  test('a store price counts as a change where that channel already has a price; a dish\'s own first price is included', async () => {
    const s = await setUp()
    const first = await s.call('create_dish_price', s.price('菜0', 'A', '12'))
    await s.approve([first.id])
    await s.call('create_dish_price', s.price('菜0', 'A', '14', { store_id: 'Main' }))
    const dish = (await s.call('search_dish', { name_zh: '菜1' })).rows[0]
    await s.call('update_dish', { id: dish.id, price: '11' })

    const { rows, columns } = await s.review()
    expect(rows.map((r) => r.name)).toEqual(['菜1'])
    expect(columns).toEqual([{ key: '|', channel: null, store: null, usualDifference: null }])
    const [own] = await s.approve([rows[0]!.cells[0]!.changeId])
    expect(own!.status).toBe('ok')

    await s.call('update_dish', { id: dish.id, price: '12' })
    expect((await s.review()).rows).toEqual([])
    expect(await db.select().from(dishPrices).where(and(eq(dishPrices.tenantId, s.tenantId)))).toHaveLength(1)
  })
})

test('every API route is reachable through the dev server\'s proxy', () => {
  const pages = new Set(['/', '/*'])
  const unreachable = [...new Set(app.routes.map((route) => route.path))].filter(
    (path) => !pages.has(path) && !API_PATHS.some((prefix) => path.startsWith(prefix)),
  )
  expect(unreachable).toEqual([])
})
