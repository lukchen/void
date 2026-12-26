import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { initialiseBusiness } from '../src/business/service.js'
import { db, pool } from '../src/db/client.js'
import { app } from '../src/index.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

describe('item 3.18 — local-mode Host/Origin guard', () => {
  // This test suite's own DATABASE_URL and HOST are both loopback (see
  // app/.env), so isLocalMode is true for every test in this process —
  // the guard is always active here, which is exactly what lets this be
  // asserted deterministically regardless of ambient database state.
  test('rejects a request whose Origin is a different site', async () => {
    const response = await app.request('/health', { headers: { origin: 'https://evil.example.com' } })
    expect(response.status).toBe(403)
  })

  test('rejects a request whose Host is not loopback — e.g. DNS rebinding', async () => {
    const response = await app.request('/health', { headers: { host: 'evil.example.com' } })
    expect(response.status).toBe(403)
  })

  test('allows an ordinary loopback request through', async () => {
    const response = await app.request('/health', { headers: { host: 'localhost:3000', origin: 'http://localhost:5173' } })
    expect(response.status).toBe(200)
  })
})

describe('item 3.18 — GET /setup/status', () => {
  test('reports local mode on, per this test environment\'s own loopback DATABASE_URL/HOST', async () => {
    const statusResponse = await app.request('/setup/status', { headers: { host: 'localhost:3000' } })
    expect(statusResponse.status).toBe(200)
    const body = (await statusResponse.json()) as { localMode: boolean }
    expect(body.localMode).toBe(true)
  })
})

describe('item 3.18 — POST /setup', () => {
  const HEADERS = { 'content-type': 'application/json', host: 'localhost:3000' }

  test('rejects input that fails validation, before any guard runs', async () => {
    const response = await app.request('/setup', {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ businessName: '' }),
    })
    expect(response.status).toBe(400)
  })

  test('refuses once setup has already been completed', async () => {
    await initialiseBusiness(db, {
      businessName: 'Done Already Co',
      timezone: 'America/New_York',
      storeName: 'Main',
      ownerEmail: `done-already-${randomUUID()}@test.local`,
      ownerPassword: 'irrelevant',
    })

    const response = await app.request('/setup', {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ businessName: 'Too Late Co', storeName: 'Main', timezone: 'America/New_York' }),
    })
    expect(response.status).toBe(409)
  })
})
