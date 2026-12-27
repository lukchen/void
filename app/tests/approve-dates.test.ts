import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, test } from 'vitest'
import { initialiseBusiness } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords, channels, dishes, dishPrices, ingredients, quotes, rawFiles, recipes, suppliers } from '../src/db/schema.js'
import { app } from '../src/index.js'
import { executeTool } from '../src/tools/execute.js'
import { Writer } from '../src/writer/service.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const email = `owner-${randomUUID()}@test.local`
  const password = 'correct horse battery staple'
  const { businessId: tenantId } = await initialiseBusiness(db, {
    businessName: 'Dates Co',
    timezone: 'America/New_York',
    storeName: 'Main',
    ownerEmail: email,
    ownerPassword: password,
  })
  const response = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const cookie = /void_session=[^;]+/.exec(response.headers.get('set-cookie') ?? '')![0]
  const post = (path: string, body: unknown = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tenant-id': tenantId, cookie },
      body: JSON.stringify(body),
    })
  const catalog = new Catalog(db, tenantId)
  const ctx = { db, pool, tenantId, catalog, actorId: 'local-ai' }

  const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Ding Ho Foods' }).returning()
  const [ingredient] = await db.insert(ingredients).values({ tenantId, nameZh: '小米辣', baseUnit: 'lb' }).returning()
  return { tenantId, ctx, catalog, writer: new Writer(db, tenantId, catalog), post, supplierId: supplier!.id, ingredientId: ingredient!.id }
}

const QUOTED_AT = '2026-05-01T00:00:00.000Z'

type SetUp = Awaited<ReturnType<typeof setUp>>
async function proposeQuote(s: SetUp, patch: Record<string, unknown> = {}) {
  return (await executeTool(s.ctx, 'create_quote', {
    ingredient_id: s.ingredientId,
    supplier_id: s.supplierId,
    price_per_unit: '3.00',
    unit: 'lb',
    preferred: true,
    quoted_at: QUOTED_AT,
    __low_confidence__: true,
    ...patch,
  })) as { id: string; rowId: string; status: string }
}

describe('item 3.28 — approving a pending change that contains a date', () => {
  test('a low-confidence quote is approved and takes effect', async () => {
    const s = await setUp()
    const record = await proposeQuote(s)
    expect(record.status).toBe('pending')

    expect((await s.post(`/change-records/${record.id}/approve`)).status).toBe(200)
    const [quote] = await db.select().from(quotes).where(eq(quotes.id, record.rowId))
    expect(quote!.quotedAt!.toISOString()).toBe(QUOTED_AT)
    expect(quote!.pricePerUnit).toBe('3.00')
  })

  test('a dish price is approved and takes effect', async () => {
    const s = await setUp()
    const { tenantId } = s
    const [recipe] = await db.insert(recipes).values({ tenantId, nameZh: '粉', yieldQty: '1', yieldUnit: 'serving' }).returning()
    const [dish] = await db.insert(dishes).values({ tenantId, nameZh: '粉', recipeId: recipe!.id }).returning()
    const [channel] = await db.insert(channels).values({ tenantId, key: 'pickup' }).returning()
    const record = (await executeTool(s.ctx, 'create_dish_price', {
      dish_id: dish!.id,
      channel_id: channel!.id,
      price: '15.95',
      effective_at: QUOTED_AT,
    })) as { id: string; rowId: string }

    expect((await s.post(`/change-records/${record.id}/approve`)).status).toBe(200)
    const [price] = await db.select().from(dishPrices).where(eq(dishPrices.id, record.rowId))
    expect(price!.effectiveAt.toISOString()).toBe(QUOTED_AT)
  })

  test('a pending update of a dated field is approved, and undoing it restores the original date', async () => {
    const s = await setUp()
    const created = await proposeQuote(s, { __low_confidence__: false })
    expect(created.status).toBe('approved')

    const update = (await executeTool(s.ctx, 'update_quote', {
      id: created.rowId,
      quoted_at: '2026-06-15',
      __low_confidence__: true,
    })) as { id: string }
    expect((await s.post(`/change-records/${update.id}/approve`)).status).toBe(200)
    const read = async () => (await db.select().from(quotes).where(eq(quotes.id, created.rowId)))[0]
    expect((await read())!.quotedAt!.toISOString()).toBe('2026-06-15T00:00:00.000Z')

    expect((await s.post(`/change-records/${update.id}/undo`)).status).toBe(200)
    expect((await read())!.quotedAt!.toISOString()).toBe(QUOTED_AT)

    // ...and the create itself can still be undone after that.
    expect((await s.post(`/change-records/${created.id}/undo`)).status).toBe(200)
    expect(await read()).toBeUndefined()
  })

  test('a newer change to the same date is still reported as a conflict', async () => {
    const s = await setUp()
    const created = await proposeQuote(s, { __low_confidence__: false })
    const stale = (await executeTool(s.ctx, 'update_quote', { id: created.rowId, quoted_at: '2026-06-15', __low_confidence__: true })) as { id: string }
    await executeTool(s.ctx, 'update_quote', { id: created.rowId, quoted_at: '2026-07-01' })
    expect((await s.post(`/change-records/${stale.id}/approve`)).status).toBe(409)
  })

  test('a pending raw file keeps its exact bytes', async () => {
    const s = await setUp()
    const content = Buffer.from([0, 255, 1, 254, 137, 80])
    const record = (await executeTool(s.ctx, 'create_raw_file', {
      kind: 'photo',
      original_name: 'a.png',
      mime_type: 'image/png',
      content: content.toString('base64'),
      __low_confidence__: true,
    })) as { id: string; rowId: string }
    await s.writer.approve(record.id, 'owner')
    const [file] = await db.select().from(rawFiles).where(eq(rawFiles.id, record.rowId))
    expect(file!.content!.equals(content)).toBe(true)
  })

  test('a pending row and the pending row it refers to can be approved together, in either order (item 3.32)', async () => {
    const s = await setUp()
    const created = (await executeTool(s.ctx, 'create_ingredient', { name_zh: '新料', base_unit: 'lb', __low_confidence__: true })) as { id: string; rowId: string }
    const quote = await proposeQuote(s, { ingredient_id: created.rowId })
    const response = await s.post('/change-records/bulk-approve', { ids: [quote.id, created.id] })
    const { results } = (await response.json()) as { results: { id: string; status: string }[] }
    expect(results).toMatchObject([{ id: quote.id, status: 'ok' }, { id: created.id, status: 'ok' }])
  })

  test('one bad record in a bulk request reports its own error and does not fail the rest', async () => {
    const s = await setUp()
    const before = await proposeQuote(s)
    // Each for its own ingredient: a second first price for the same one
    // is confirmed on its own (item 3.42).
    const another = async (name: string) => ((await executeTool(s.ctx, 'create_ingredient', { name_zh: name, base_unit: 'lb' })) as { rowId: string }).rowId
    const bad = await proposeQuote(s, { ingredient_id: await another('第二样'), supplier_id: randomUUID() })
    const after = await proposeQuote(s, { ingredient_id: await another('第三样') })

    const response = await s.post('/change-records/bulk-approve', { ids: [before.id, bad.id, after.id] })
    expect(response.status).toBe(200)
    const { results } = (await response.json()) as { results: { id: string; status: string; error?: string }[] }
    expect(results.map((r) => r.status)).toEqual(['ok', 'error', 'ok'])
    expect(results[1]!.error).toBe('This refers to a record that does not exist.')

    const [stillPending] = await db.select().from(changeRecords).where(eq(changeRecords.id, bad.id))
    expect(stillPending!.status).toBe('pending')
  })
})
