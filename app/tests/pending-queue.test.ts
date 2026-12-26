import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { initialiseBusiness } from '../src/business/service.js'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { dishes, ingredients, quotes, recipes, suppliers } from '../src/db/schema.js'
import { env } from '../src/env.js'
import { EventHub, resetEventHub } from '../src/events/hub.js'
import { ChangeListener, stopEventListener } from '../src/events/listener.js'
import { app } from '../src/index.js'
import { Writer, WriterConflictError, WriterError, requiresIndividualConfirmation } from '../src/writer/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await stopEventListener()
  await pool.end()
})

let listener: ChangeListener | undefined

afterEach(async () => {
  resetEventHub()
  if (listener) await listener.stop()
  listener = undefined
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerCoreEntityTypes(catalog)
  const writer = new Writer(db, tenantId, catalog)
  return { tenantId, catalog, writer }
}

async function waitFor<T>(check: () => T | undefined, timeoutMs = 2000): Promise<T> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const value = check()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('timed out waiting for condition')
}

async function seedIngredient(tenantId: string) {
  const [ingredient] = await db
    .insert(ingredients)
    .values({ tenantId, nameZh: '花生', nameEn: 'peanut', baseUnit: 'g', allergens: [] })
    .returning()
  if (!ingredient) throw new Error('insert failed')
  return ingredient
}

async function seedDish(tenantId: string, price = '10.00') {
  const [recipe] = await db
    .insert(recipes)
    .values({ tenantId, nameZh: '测试菜', nameEn: 'test dish', yieldQty: '1', yieldUnit: 'serving' })
    .returning()
  if (!recipe) throw new Error('insert failed')
  const [dish] = await db
    .insert(dishes)
    .values({ tenantId, nameZh: '测试菜', nameEn: 'test dish', recipeId: recipe.id, price })
    .returning()
  if (!dish) throw new Error('insert failed')
  return dish
}

async function seedQuote(tenantId: string) {
  const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Ding Ho Foods' }).returning()
  if (!supplier) throw new Error('insert failed')
  const [ingredient] = await db
    .insert(ingredients)
    .values({ tenantId, nameZh: '牛腩', nameEn: 'beef brisket', baseUnit: 'lb' })
    .returning()
  if (!ingredient) throw new Error('insert failed')
  const [quote] = await db
    .insert(quotes)
    .values({
      tenantId,
      ingredientId: ingredient.id,
      supplierId: supplier.id,
      pricePerUnit: '5.00',
      unit: 'lb',
      quotedAt: new Date(),
    })
    .returning()
  if (!quote) throw new Error('insert failed')
  return quote
}

async function setUpOwner() {
  const email = `owner-${randomUUID()}@test.local`
  const password = 'correct horse battery staple'
  const result = await initialiseBusiness(db, {
    businessName: 'Test Co',
    timezone: 'America/New_York',
    storeName: 'Main',
    ownerEmail: email,
    ownerPassword: password,
  })
  return { ...result, email, password }
}

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get('set-cookie')
  if (!setCookie) throw new Error('no set-cookie header')
  const match = /void_session=([^;]+)/.exec(setCookie)
  if (!match) throw new Error('no void_session cookie in set-cookie header')
  return `void_session=${match[1]}`
}

async function login(email: string, password: string): Promise<string> {
  const response = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  expect(response.status).toBe(200)
  return sessionCookieFrom(response)
}

describe('item 3.13 — pending queue, history and undo', () => {
  test('two simultaneous approvals of the same change apply once', async () => {
    const { tenantId, writer } = await setUpTenant()
    const dish = await seedDish(tenantId)

    // dish.price is confirm-tier, so this lands in "pending" rather than
    // auto-applying — there has to be something pending to race on.
    const record = await writer.propose({
      entityTypeKey: 'dish',
      operation: 'update',
      rowId: dish.id,
      patch: { price: '12.00' },
      proposedBy: 'ai',
    })
    expect(record.status).toBe('pending')

    const [first, second] = await Promise.allSettled([
      writer.approve(record.id, 'owner:a'),
      writer.approve(record.id, 'owner:b'),
    ])

    const outcomes = [first, second]
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
    const failed = outcomes.filter((o) => o.status === 'rejected')
    expect(failed).toHaveLength(1)
    expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(WriterError)

    const [row] = await db.select().from(dishes).where(eq(dishes.id, dish.id))
    expect(row?.price).toBe('12.00')
  })

  test('approving conflicts only when the row changed on the field this change itself touches', async () => {
    const { tenantId, writer } = await setUpTenant()
    const ingredient = await seedIngredient(tenantId)

    const record = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'update',
      rowId: ingredient.id,
      patch: { allergens: ['peanut'] },
      proposedBy: 'ai',
    })
    expect(record.status).toBe('pending')

    // A concurrent edit to a *different* field — not a conflict.
    await db.update(ingredients).set({ baseUnit: 'kg' }).where(eq(ingredients.id, ingredient.id))
    const approved = await writer.approve(record.id, 'owner')
    expect(approved.status).toBe('approved')

    // A second pending change, this time clobbered on the field it itself
    // set — that is a conflict.
    const record2 = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'update',
      rowId: ingredient.id,
      patch: { allergens: ['peanut', 'tree nut'] },
      proposedBy: 'ai',
    })
    await db.update(ingredients).set({ allergens: ['shellfish'] }).where(eq(ingredients.id, ingredient.id))

    await expect(writer.approve(record2.id, 'owner')).rejects.toThrow(WriterConflictError)
  })

  test('undo conflicts when a newer change has touched the same row since', async () => {
    const { tenantId, writer } = await setUpTenant()

    const record = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'create',
      patch: { name_zh: '新食材', name_en: 'new ingredient', base_unit: 'g' },
      proposedBy: 'ai',
    })
    expect(record.status).toBe('approved')

    await db.update(ingredients).set({ nameZh: '被改过了' }).where(eq(ingredients.id, record.rowId))

    await expect(writer.undo(record.id, 'owner')).rejects.toThrow(WriterConflictError)
  })

  test('undo restores the old value, and both events show in history', async () => {
    const { tenantId, writer } = await setUpTenant()
    const ingredient = await seedIngredient(tenantId)

    const record = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'update',
      rowId: ingredient.id,
      patch: { base_unit: 'kg' },
      proposedBy: 'ai',
    })
    expect(record.status).toBe('approved')

    const undoRecord = await writer.undo(record.id, 'owner')
    expect(undoRecord.status).toBe('approved')
    expect(undoRecord.undoes).toBe(record.id)

    const [row] = await db.select().from(ingredients).where(eq(ingredients.id, ingredient.id))
    expect(row?.baseUnit).toBe('g')

    const history = await writer.history('ingredient', ingredient.id)
    const ids = history.map((h) => h.id)
    expect(ids).toContain(record.id)
    expect(ids).toContain(undoRecord.id)
  })

  test('requiresIndividualConfirmation flags price (both forms) and allergens, nothing else', () => {
    expect(requiresIndividualConfirmation('dish_price', { price: '10.00' })).toBe(true)
    expect(requiresIndividualConfirmation('dish', { price: '10.00' })).toBe(true)
    expect(requiresIndividualConfirmation('dish', { name_zh: 'x' })).toBe(false)
    expect(requiresIndividualConfirmation('ingredient', { allergens: ['peanut'] })).toBe(true)
    expect(requiresIndividualConfirmation('ingredient', { name_zh: 'x' })).toBe(false)
    // A supplier quote's price_per_unit is confirm-tier too, but it's an
    // ordinary routine confirmation (quotes change often) — not one of
    // rule 8's three always-individual guardrails.
    expect(requiresIndividualConfirmation('quote', { price_per_unit: '5.00' })).toBe(false)
  })

  test('a new pending change notifies the "change_record" live-update channel', async () => {
    const { tenantId, writer } = await setUpTenant()
    const dish = await seedDish(tenantId)

    listener = new ChangeListener(env.DATABASE_URL)
    await listener.start()
    const hub = new EventHub(listener)

    const received: string[] = []
    hub.subscribe(tenantId, (event, data) => {
      const payload = data as { entityTypeKey?: string }
      if (event === 'changed' && payload.entityTypeKey === 'change_record') received.push(event)
    })

    await writer.propose({
      entityTypeKey: 'dish',
      operation: 'update',
      rowId: dish.id,
      patch: { price: '15.00' },
      proposedBy: 'ai',
    })

    await waitFor(() => (received.length > 0 ? true : undefined))
    expect(received.length).toBeGreaterThan(0)
  })

  describe('HTTP endpoints', () => {
    test('bulk-approve approves an ordinary change but skips one that requires individual confirmation', async () => {
      const owner = await setUpOwner()
      const cookie = await login(owner.email, owner.password)
      const tenantId = owner.businessId

      const writer = new Writer(db, tenantId, new Catalog(db, tenantId))
      const quote = await seedQuote(tenantId)
      const dish = await seedDish(tenantId)

      const ordinary = await writer.propose({
        entityTypeKey: 'quote',
        operation: 'update',
        rowId: quote.id,
        patch: { price_per_unit: '6.50' },
        proposedBy: 'ai',
      })
      const priceChange = await writer.propose({
        entityTypeKey: 'dish',
        operation: 'update',
        rowId: dish.id,
        patch: { price: '20.00' },
        proposedBy: 'ai',
      })
      expect(ordinary.status).toBe('pending')
      expect(priceChange.status).toBe('pending')

      const response = await app.request('/change-records/bulk-approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, 'x-tenant-id': tenantId },
        body: JSON.stringify({ ids: [ordinary.id, priceChange.id] }),
      })
      expect(response.status).toBe(200)
      const body = (await response.json()) as { results: Array<{ id: string; status: string; error?: string }> }

      const ordinaryResult = body.results.find((r) => r.id === ordinary.id)
      const priceResult = body.results.find((r) => r.id === priceChange.id)
      expect(ordinaryResult?.status).toBe('ok')
      expect(priceResult?.status).toBe('error')
      expect(priceResult?.error).toMatch(/individually/)

      const [dishRow] = await db.select().from(dishes).where(eq(dishes.id, dish.id))
      expect(dishRow?.price).not.toBe('20.00')
      const [quoteRow] = await db.select().from(quotes).where(eq(quotes.id, quote.id))
      expect(quoteRow?.pricePerUnit).toBe('6.50')
    })

    test('bulk-reject rejects several at once', async () => {
      const owner = await setUpOwner()
      const cookie = await login(owner.email, owner.password)
      const tenantId = owner.businessId
      const writer = new Writer(db, tenantId, new Catalog(db, tenantId))
      const a = await seedIngredient(tenantId)
      const b = await seedIngredient(tenantId)

      const recordA = await writer.propose({
        entityTypeKey: 'ingredient',
        operation: 'update',
        rowId: a.id,
        patch: { allergens: ['peanut'] },
        proposedBy: 'ai',
      })
      const recordB = await writer.propose({
        entityTypeKey: 'ingredient',
        operation: 'update',
        rowId: b.id,
        patch: { allergens: ['peanut'] },
        proposedBy: 'ai',
      })

      const response = await app.request('/change-records/bulk-reject', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, 'x-tenant-id': tenantId },
        body: JSON.stringify({ ids: [recordA.id, recordB.id] }),
      })
      expect(response.status).toBe(200)
      const body = (await response.json()) as { results: Array<{ id: string; status: string }> }
      expect(body.results.every((r) => r.status === 'ok')).toBe(true)
    })

    test('undo endpoint: owner can undo, a conflict reports 409', async () => {
      const owner = await setUpOwner()
      const cookie = await login(owner.email, owner.password)
      const tenantId = owner.businessId
      const writer = new Writer(db, tenantId, new Catalog(db, tenantId))
      const ingredient = await seedIngredient(tenantId)

      const record = await writer.propose({
        entityTypeKey: 'ingredient',
        operation: 'update',
        rowId: ingredient.id,
        patch: { base_unit: 'kg' },
        proposedBy: 'ai',
      })
      expect(record.status).toBe('approved')

      const ok = await app.request(`/change-records/${record.id}/undo`, {
        method: 'POST',
        headers: { cookie, 'x-tenant-id': tenantId },
      })
      expect(ok.status).toBe(200)

      const record2 = await writer.propose({
        entityTypeKey: 'ingredient',
        operation: 'update',
        rowId: ingredient.id,
        patch: { base_unit: 'kg' },
        proposedBy: 'ai',
      })
      await db.update(ingredients).set({ baseUnit: 'lb' }).where(eq(ingredients.id, ingredient.id))

      const conflict = await app.request(`/change-records/${record2.id}/undo`, {
        method: 'POST',
        headers: { cookie, 'x-tenant-id': tenantId },
      })
      expect(conflict.status).toBe(409)
    })

    test("GET /change-records/history returns a row's full history, oldest-first", async () => {
      const owner = await setUpOwner()
      const cookie = await login(owner.email, owner.password)
      const tenantId = owner.businessId
      const writer = new Writer(db, tenantId, new Catalog(db, tenantId))
      const ingredient = await seedIngredient(tenantId)

      await writer.propose({
        entityTypeKey: 'ingredient',
        operation: 'update',
        rowId: ingredient.id,
        patch: { base_unit: 'kg' },
        proposedBy: 'ai',
      })

      const response = await app.request(`/change-records/history?entity_type_key=ingredient&row_id=${ingredient.id}`, {
        headers: { cookie, 'x-tenant-id': tenantId },
      })
      expect(response.status).toBe(200)
      const body = (await response.json()) as { result: Array<{ entityTypeKey: string; rowId: string }> }
      expect(body.result.length).toBeGreaterThan(0)
      expect(body.result[0]?.entityTypeKey).toBe('ingredient')
    })
  })
})
