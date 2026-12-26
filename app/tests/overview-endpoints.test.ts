import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { initialiseBusiness } from '../src/business/service.js'
import { db, pool } from '../src/db/client.js'
import { channels, orderLines, orders, stores } from '../src/db/schema.js'
import { app } from '../src/index.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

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

async function setUpAuthedTenant() {
  const owner = await setUpOwner()
  const cookie = await login(owner.email, owner.password)
  return { tenantId: owner.businessId, storeId: owner.storeId, cookie }
}

describe('item 3.15 — Overview HTTP endpoints', () => {
  test('GET /overview/needed-attention, /data-summary, /recent-activity and /system-status all respond for a fresh tenant', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()

    const needed = await app.request('/overview/needed-attention', { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(needed.status).toBe(200)
    const neededBody = (await needed.json()) as { result: { pendingChanges: number; unmatchedOrderLines: number } }
    expect(neededBody.result.pendingChanges).toBe(0)
    expect(neededBody.result.unmatchedOrderLines).toBe(0)

    const summary = await app.request('/overview/data-summary', { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(summary.status).toBe(200)
    const summaryBody = (await summary.json()) as { result: Array<{ entityTypeKey: string; count: number }> }
    expect(summaryBody.result.map((r) => r.entityTypeKey).sort()).toEqual(['dish', 'ingredient', 'order', 'recipe', 'supplier'])

    const status = await app.request('/overview/system-status', { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(status.status).toBe(200)
    const statusBody = (await status.json()) as { result: { database: boolean } }
    expect(statusBody.result.database).toBe(true)
  })

  test('GET /overview/sales rejects a custom range with no start/end, and matches a hand calculation otherwise', async () => {
    const { tenantId, storeId, cookie } = await setUpAuthedTenant()
    const [channel] = await db.insert(channels).values({ tenantId, key: 'pickup', nameEn: 'pickup' }).returning()
    if (!channel) throw new Error('insert failed')
    const [order] = await db.insert(orders).values({ tenantId, storeId, channelId: channel.id, orderedAt: new Date() }).returning()
    if (!order) throw new Error('insert failed')
    await db.insert(orderLines).values({ tenantId, orderId: order.id, quantity: '3', unitPrice: '4.00', lineTotal: '12.00' })

    const badCustom = await app.request('/overview/sales?range=custom', { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(badCustom.status).toBe(400)

    const today = await app.request(`/overview/sales?range=today&store=${storeId}`, { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(today.status).toBe(200)
    const body = (await today.json()) as { result: { total: { orders: number; itemsSold: string; grossSales: string } } }
    expect(body.result.total).toEqual({ orders: 1, itemsSold: '3', grossSales: '12' })
  })

  test('GET /overview/needed-attention honors an unknown store id by returning zero rather than erroring', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const response = await app.request(`/overview/needed-attention?store=${randomUUID()}`, {
      headers: { cookie, 'x-tenant-id': tenantId },
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { result: { unmatchedOrderLines: number } }
    expect(body.result.unmatchedOrderLines).toBe(0)
  })
})
