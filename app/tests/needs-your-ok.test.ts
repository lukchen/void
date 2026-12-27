import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, test } from 'vitest'
import type { PriceReview } from '../src/blocks/price-review.js'
import type { PriceEffects } from '../src/blocks/price-effects.js'
import { initialiseBusiness } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords, dishPrices, provenance, quotes } from '../src/db/schema.js'
import { app } from '../src/index.js'
import { executeTool } from '../src/tools/execute.js'
import type { NeedsYourOk } from '../src/writer/decisions.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const email = `owner-${randomUUID()}@test.local`
  const password = 'correct horse battery staple'
  const { businessId: tenantId } = await initialiseBusiness(db, { businessName: 'OK', timezone: 'America/New_York', storeName: 'Main', ownerEmail: email, ownerPassword: password })
  const login = await app.request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
  const headers = { 'content-type': 'application/json', 'x-tenant-id': tenantId, cookie: /void_session=[^;]+/.exec(login.headers.get('set-cookie') ?? '')![0] }
  const get = async <T>(path: string) => ((await (await app.request(path, { headers })).json()) as { result: T }).result
  const post = (path: string, body: unknown = {}) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) })
  const decide = async (path: string, ids: string[], extra = {}) => ((await (await post(`/change-records/${path}`, { ids, ...extra })).json()) as { results: { id: string; status: string; error?: string }[] }).results
  const page = () => get<NeedsYourOk>('/change-records/decisions')
  const review = () => get<PriceReview>('/change-records/first-prices')
  const ctx = { db, pool, tenantId, catalog: new Catalog(db, tenantId), actorId: 'local-ai' }
  const call = (name: string, input: Record<string, unknown>) => executeTool(ctx, name, input) as Promise<any>
  const quote = (ingredient: string, price: string, extra = {}) => ({ ingredient_id: ingredient, supplier_id: 'S', price_per_unit: price, unit: 'g', preferred: true, quoted_at: '2026-12-01', ...extra })
  const dishPrice = (dish: string, channel: string, price: string) => ({ dish_id: dish, channel_id: channel, price, effective_at: '2026-12-20' })

  await call('create_records', {
    groups: [
      { entity_type_key: 'supplier', rows: [{ name: 'S' }] },
      { entity_type_key: 'ingredient', rows: ['面', '葱', '姜'].map((name_zh) => ({ name_zh, base_unit: 'g' })) },
      { entity_type_key: 'quote', rows: [quote('面', '0.03')] },
      { entity_type_key: 'recipe', rows: [{ name_zh: '面方', yield_qty: '1', yield_unit: 'bowl' }, { name_zh: '葱面方', yield_qty: '1', yield_unit: 'bowl' }] },
      {
        entity_type_key: 'recipe_line',
        rows: [
          { recipe_id: '面方', ingredient_id: '面', quantity: '100', unit: 'g' }, // costs 3.00
          { recipe_id: '葱面方', ingredient_id: '面', quantity: '100', unit: 'g' },
          { recipe_id: '葱面方', ingredient_id: '葱', quantity: '10', unit: 'g' },
        ],
      },
      { entity_type_key: 'channel', rows: ['A', 'B'].map((key) => ({ key, name_en: key })) },
      { entity_type_key: 'dish', rows: [{ name_zh: '光面', recipe_id: '面方' }, { name_zh: '葱面', recipe_id: '葱面方' }, { name_zh: '大碗', recipe_id: '面方' }] },
    ],
  })
  return { tenantId, call, post, get, decide, page, review, quote, dishPrice }
}

const pendingOf = (tenantId: string) => db.select().from(changeRecords).where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending')))

describe('item 3.42 — changes waiting are grouped by decision', () => {
  test('many rows, three decisions, and every change in exactly one of them', async () => {
    const s = await setUp()
    await s.call('batch_create', { entity_type_key: 'dish_price', rows: ['光面', '葱面', '大碗'].flatMap((dish) => ['A', 'B'].map((channel) => s.dishPrice(dish, channel, '12'))) })
    await s.call('batch_create', { entity_type_key: 'quote', rows: [s.quote('葱', '0.01', { __low_confidence__: true }), s.quote('姜', '0.02', { __low_confidence__: true })] })
    await s.call('batch_create', { entity_type_key: 'channel_fee', rows: ['A', 'B'].map((channel) => ({ channel_id: channel, commission_percent: '30', effective_at: '2026-12-01' })) })

    const { decisions, waiting } = await s.page()
    expect(decisions.map((d) => [d.key, d.count])).toEqual([['first_prices', 6], ['quote:create', 2], ['channel_fee:create', 2]])
    expect(decisions[1]).toMatchObject({ estimated: true })
    expect(waiting).toBe(0)
    const ids = decisions.flatMap((d) => d.changeIds)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.sort()).toEqual((await pendingOf(s.tenantId)).map((record) => record.id).sort())
  })

  test('replacing a price in force is its own decision, with what it is now, and never goes in a bulk', async () => {
    const s = await setUp()
    await s.call('create_dish_price', s.dishPrice('光面', 'A', '12'))
    await s.decide('bulk-approve-first-prices', (await s.page()).decisions[0]!.changeIds, { confirmed: true })
    await s.call('create_dish_price', s.dishPrice('光面', 'A', '13'))
    await s.call('create_quote', s.quote('面', '0.05', { quoted_at: '2026-12-20', __low_confidence__: true }))
    const { rows } = await s.call('search_quote', {})
    await s.call('update_quote', { id: rows[0].id, price_per_unit: '0.04' })
    // An older price, or a supplier that is not used, replaces nothing.
    await s.call('create_quote', s.quote('面', '0.02', { quoted_at: '2026-01-01', __low_confidence__: true }))
    await s.call('create_quote', s.quote('面', '0.01', { preferred: false, quoted_at: '2026-12-20', __low_confidence__: true }))

    const { decisions } = await s.page()
    const single = decisions.filter((d) => d.kind === 'single')
    expect(single.map((d) => [d.entityTypeKey, d.items[0]!.now]).sort()).toEqual([['dish_price', '12'], ['quote', '0.03'], ['quote', '0.03']])
    expect(decisions.filter((d) => d.kind !== 'single').map((d) => [d.key, d.count])).toEqual([['quote:create', 2]])

    for (const result of await s.decide('bulk-approve', single.flatMap((d) => d.changeIds))) expect(result.status).toBe('error')
    expect((await s.post(`/change-records/${single[0]!.changeIds[0]}/approve`)).status).toBe(200)
  })

  test('two first prices for one ingredient: only the first goes through together, the other is then a replacement', async () => {
    const s = await setUp()
    await s.call('batch_create', { entity_type_key: 'quote', rows: [s.quote('葱', '0.01', { __low_confidence__: true }), s.quote('葱', '0.02', { __low_confidence__: true })] })
    const outcomes = (await s.decide('bulk-approve', (await s.page()).decisions[0]!.changeIds)).map((r) => r.status)
    expect(outcomes.sort()).toEqual(['error', 'ok'])
    expect((await s.page()).decisions.map((d) => d.kind)).toEqual(['single'])
  })

  test('what refers to something still waiting is held back until that is decided', async () => {
    const s = await setUp()
    await s.call('create_records', {
      groups: [
        { entity_type_key: 'ingredient', rows: [{ name_zh: '蒜', base_unit: 'g', __low_confidence__: true }] },
        { entity_type_key: 'quote', rows: [s.quote('蒜', '0.01')] },
      ],
    })
    const before = await s.page()
    expect(before.decisions.map((d) => d.key)).toEqual(['ingredient:create'])
    expect(before.waiting).toBe(1)
    await s.decide('bulk-approve', before.decisions[0]!.changeIds)
    const after = await s.page()
    expect(after.decisions.map((d) => d.key)).toEqual(['quote:create'])
    expect(after.waiting).toBe(0)
  })

  test('changing the allergens of an ingredient stands alone', async () => {
    const s = await setUp()
    const { rows } = await s.call('search_ingredient', { name_zh: '面' })
    await s.call('update_ingredient', { id: rows[0].id, allergens: ['wheat'] })
    expect((await s.page()).decisions).toMatchObject([{ kind: 'single', count: 1 }])
  })
})

describe('item 3.42 — correcting, confirming and undoing', () => {
  test('a corrected price is what gets confirmed, says who typed it, and keeps what the AI read', async () => {
    const s = await setUp()
    await s.call('create_quote', s.quote('葱', '0.01', { __low_confidence__: true }))
    const [original] = await pendingOf(s.tenantId)
    const response = await s.post(`/change-records/${original!.id}/revise`, { values: { price_per_unit: '0.015' } })
    expect(response.status).toBe(200)

    const { decisions, recent } = await s.page()
    expect(recent).toEqual([]) // a correction is not a refusal
    expect(decisions[0]!.items[0]!.change.patch).toMatchObject({ price_per_unit: '0.015' })
    const [approved] = await s.decide('bulk-approve', decisions[0]!.changeIds)
    expect(approved!.status).toBe('ok')

    const [stored] = await db.select().from(quotes).where(and(eq(quotes.tenantId, s.tenantId), eq(quotes.id, original!.rowId)))
    expect(stored!.pricePerUnit).toBe('0.015')
    const [source] = await db.select().from(provenance).where(eq(provenance.id, stored!.provenanceId!))
    expect(source!.source).toBe('manual')
    const [kept] = await db.select().from(changeRecords).where(eq(changeRecords.id, original!.id))
    expect(kept).toMatchObject({ status: 'rejected', patch: { price_per_unit: '0.01' } })
  })

  test('a pack price is corrected as a pack, and the unit price follows', async () => {
    const s = await setUp()
    await s.call('create_quote', { ingredient_id: '葱', supplier_id: 'S', pack_price: '10', pack_quantity: '50', unit: 'g', preferred: true, quoted_at: '2026-12-01', __low_confidence__: true })
    const [original] = await pendingOf(s.tenantId)
    expect((await s.post(`/change-records/${original!.id}/revise`, { values: { pack_price: '11' } })).status).toBe(200)
    expect((await pendingOf(s.tenantId))[0]!.patch).toMatchObject({ pack_price: '11', price_per_unit: '0.22' })
  })

  test('only a number the change already sets can be corrected, and only while it waits', async () => {
    const s = await setUp()
    await s.call('create_dish_price', s.dishPrice('光面', 'A', '12'))
    const [original] = await pendingOf(s.tenantId)
    const revise = async (values: unknown) => (await s.post(`/change-records/${original!.id}/revise`, { values })).status
    expect(await revise({ dish_id: randomUUID() })).toBe(400)
    expect(await revise({ commission_percent: '3' })).toBe(400)
    expect(await revise({ price: 'abc' })).toBe(400)
    expect(await revise({ price: '13' })).toBe(200)
    expect(await revise({ price: '14' })).toBe(400)
    expect(await pendingOf(s.tenantId)).toHaveLength(1)
  })

  test('undoing a confirmed group takes the prices out again and puts it back to be confirmed', async () => {
    const s = await setUp()
    await s.call('batch_create', { entity_type_key: 'dish_price', rows: ['光面', '葱面', '大碗'].map((dish) => s.dishPrice(dish, 'A', '12')) })
    await s.decide('bulk-approve-first-prices', (await s.page()).decisions[0]!.changeIds, { confirmed: true })
    const { decisions, recent } = await s.page()
    expect(decisions).toEqual([])
    expect(recent).toMatchObject([{ status: 'approved', count: 3, entityTypeKeys: ['dish_price'] }])

    const results = await s.decide('put-back', recent[0]!.changeIds)
    expect(results.every((r) => r.status === 'ok')).toBe(true)
    expect(await db.select().from(dishPrices).where(eq(dishPrices.tenantId, s.tenantId))).toEqual([])
    const after = await s.page()
    expect(after.decisions.map((d) => [d.key, d.count])).toEqual([['first_prices', 3]])
    expect(after.recent).toEqual([])
    // Asked twice, it is not put back twice.
    expect((await s.decide('put-back', recent[0]!.changeIds)).every((r) => r.status === 'error')).toBe(true)
    // And it can be confirmed again.
    expect((await s.decide('bulk-approve-first-prices', after.decisions[0]!.changeIds, { confirmed: true })).every((r) => r.status === 'ok')).toBe(true)
  })

  test('a refused change can be put back; what is put back in a group may depend on each other', async () => {
    const s = await setUp()
    await s.call('create_records', { groups: [{ entity_type_key: 'supplier', rows: [{ name: 'T', __low_confidence__: true }] }, { entity_type_key: 'quote', rows: [s.quote('葱', '0.01', { supplier_id: 'T' })] }] })
    const ids = (await pendingOf(s.tenantId)).map((record) => record.id)
    await s.decide('bulk-reject', ids)
    expect((await s.page()).recent).toMatchObject([{ status: 'rejected', count: 2 }])
    expect((await s.decide('put-back', ids)).every((r) => r.status === 'ok')).toBe(true)

    expect((await s.decide('bulk-approve', ids)).map((r) => r.error ?? r.status)).toEqual(['ok', 'ok'])
    expect((await s.decide('put-back', ids)).map((r) => r.error ?? r.status)).toEqual(['ok', 'ok'])
    expect(await pendingOf(s.tenantId)).toHaveLength(2)
  })
})

describe('item 3.42 — the table to check says what stands out', () => {
  test('the usual difference per channel, and only what departs from it', async () => {
    const s = await setUp()
    const { rows: dishes } = await s.call('search_dish', {})
    for (const [name, price] of [['光面', '10.99'], ['葱面', '12.99'], ['大碗', '15.99']]) {
      const change = await s.call('update_dish', { id: dishes.find((d: any) => d.nameZh === name).id, price })
      await s.post(`/change-records/${change.id}/approve`)
    }
    await s.call('batch_create', {
      entity_type_key: 'dish_price',
      rows: [s.dishPrice('光面', 'A', '11.99'), s.dishPrice('葱面', 'A', '13.99'), s.dishPrice('大碗', 'A', '16.99'), s.dishPrice('光面', 'B', '12.99'), s.dishPrice('葱面', 'B', '14.99'), s.dishPrice('大碗', 'B', '16.99')],
    })
    const review = await s.review()
    const keyOf = (channel: string) => review.columns.find((c) => c.channel === channel)!.key
    expect(review.columns.map((c) => [c.channel, c.usualDifference])).toEqual([['A', '1'], ['B', '2']])
    const odd = review.rows.flatMap((row) => row.odd.map((o) => [row.name, o.columnKey, o.difference]))
    expect(odd).toEqual([['大碗', keyOf('B'), '1']])
    expect(review.rows[0]!.ownPrice).toBe('10.99')
  })

  test('a free choice is not below cost; it is flagged only when the whole dish would sell below cost', async () => {
    const s = await setUp()
    await s.call('create_records', {
      groups: [
        { entity_type_key: 'option_group', rows: [{ name_zh: '加面' }] },
        { entity_type_key: 'option', rows: [{ option_group_id: '加面', name_zh: '多一点' }] },
        { entity_type_key: 'option_change', rows: [{ option_id: '多一点', add_ingredient_id: '面', quantity: '50', unit: 'g' }] }, // costs 1.50
        { entity_type_key: 'dish_option_group', rows: [{ dish_id: '光面', option_group_id: '加面' }] },
      ],
    })
    const { rows: dishes } = await s.call('search_dish', { name_zh: '光面' })
    const setPrice = async (price: string) => s.post(`/change-records/${(await s.call('update_dish', { id: dishes[0].id, price })).id}/approve`)
    await setPrice('10')
    await s.call('create_option_price', { option_id: '多一点', price: '0', effective_at: '2026-12-20' })
    const warnings = async () => (await s.review()).rows.find((row) => row.kind === 'option')!.cells[0]!.warnings
    expect(await warnings()).toEqual([])
    await setPrice('4') // sells at 4, costs 3.00 + 1.50 with it
    expect(await warnings()).toEqual(['dish_below_cost'])
  })

  test('what confirming ingredient prices does for the dishes', async () => {
    const s = await setUp()
    await s.call('batch_create', { entity_type_key: 'quote', rows: [s.quote('葱', '0.01', { __low_confidence__: true }), s.quote('姜', '0.02', { __low_confidence__: true })] })
    const effects = await s.get<PriceEffects>('/change-records/price-effects')
    const names = (await s.call('search_ingredient', {})).rows as Array<{ id: string; nameZh: string }>
    const idOf = (name: string) => names.find((row) => row.nameZh === name)!.id
    expect(effects.dishesByIngredient).toEqual({ [idOf('葱')]: 1 })
    expect(effects.dishes).toBe(1)
    expect(effects.completed).toEqual(['葱面'])
    expect(idOf('姜') in effects.dishesByIngredient).toBe(false)
  })
})
