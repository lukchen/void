import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { ensureLocalOwnerUser } from '../src/auth/local-owner.js'
import { initialiseBusiness } from '../src/business/service.js'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerGraphEntityTypes } from '../src/catalog/graph-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { env } from '../src/env.js'
import { EventHub, getEventHub, resetEventHub } from '../src/events/hub.js'
import { ChangeListener, stopEventListener } from '../src/events/listener.js'
import { type ChangePayload } from '../src/events/notify.js'
import { GraphLayer } from '../src/graph/service.js'
import { app } from '../src/index.js'
import { Writer } from '../src/writer/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  // GET /events (the last test below) starts the process-wide singleton
  // listener (index.ts's ensureEventListener) — its own connection, not
  // part of `pool`, so it needs its own shutdown or it outlives this file.
  await stopEventListener()
  await pool.end()
})

async function asJson(response: Response): Promise<any> {
  return response.json()
}

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get('set-cookie')
  if (!setCookie) throw new Error('no set-cookie header')
  const match = /void_session=([^;]+)/.exec(setCookie)
  if (!match) throw new Error('no void_session cookie in set-cookie header')
  return `void_session=${match[1]}`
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

async function login(email: string, password: string): Promise<string> {
  const response = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  expect(response.status).toBe(200)
  return sessionCookieFrom(response)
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

// A real ChangeListener (its own LISTEN connection), torn down after
// every test — the listener/hub pair behind GET /events, exercised
// directly here rather than through an actual SSE round trip.
let listener: ChangeListener

afterEach(async () => {
  resetEventHub()
  if (listener) await listener.stop()
})

describe('item 3.12 — live updates', () => {
  test('a Writer-applied create notifies subscribers of that tenant, scoped by entity type', async () => {
    const tenantId = randomUUID()
    const otherTenantId = randomUUID()
    const catalog = new Catalog(db, tenantId)
    await registerCoreEntityTypes(catalog)
    const writer = new Writer(db, tenantId, catalog)

    listener = new ChangeListener(env.DATABASE_URL)
    await listener.start()
    const hub = getEventHub(listener)

    const receivedForTenant: Array<{ event: string; data: unknown }> = []
    const receivedForOther: Array<{ event: string; data: unknown }> = []
    hub.subscribe(tenantId, (event, data) => {
      receivedForTenant.push({ event, data })
    })
    hub.subscribe(otherTenantId, (event, data) => {
      receivedForOther.push({ event, data })
    })

    await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'create',
      patch: { name_zh: '香菜', name_en: 'cilantro', base_unit: 'g' },
      proposedBy: 'ai',
    })

    const changed = await waitFor(() => receivedForTenant.find((e) => e.event === 'changed'))
    expect(changed.data).toEqual({ entityTypeKey: 'ingredient' })

    // A user of another business receives no event (acceptance criterion).
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(receivedForOther).toEqual([])
  })

  test(
    'a batch of many writes to the same entity type coalesces into one broadcast',
    async () => {
      const tenantId = randomUUID()
      const catalog = new Catalog(db, tenantId)
      await registerCoreEntityTypes(catalog)
      const writer = new Writer(db, tenantId, catalog)

      listener = new ChangeListener(env.DATABASE_URL)
      await listener.start()
      // A wide coalescing window (vs. production's 150ms) so this stays
      // deterministic under CI/system load — the twenty concurrent writes
      // below just need to all land inside *some* shared window, not
      // specifically 150ms of real time.
      const hub = new EventHub(listener, 2000)

      const received: Array<{ event: string; data: unknown }> = []
      hub.subscribe(tenantId, (event, data) => {
        received.push({ event, data })
      })

      await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          writer.propose({
            entityTypeKey: 'ingredient',
            operation: 'create',
            patch: { name_zh: `料${i}`, name_en: `item${i}`, base_unit: 'g' },
            proposedBy: 'ai',
          }),
        ),
      )

      // Confirms twenty concurrent writes collapsed into a single "changed"
      // broadcast, not twenty — held off past the coalescing window above.
      const changed = await waitFor(() => received.find((e) => e.event === 'changed'), 8000)
      expect(changed).toBeDefined()
      expect(received.filter((e) => e.event === 'changed')).toHaveLength(1)
    },
    15000,
  )

  test('the graph layer (which bypasses the Writer) notifies too', async () => {
    const tenantId = randomUUID()
    const catalog = new Catalog(db, tenantId)
    await registerGraphEntityTypes(catalog)
    const graph = new GraphLayer(pool, tenantId)

    listener = new ChangeListener(env.DATABASE_URL)
    await listener.start()
    const hub = getEventHub(listener)

    const received: ChangePayload[] = []
    hub.subscribe(tenantId, (event, data) => {
      if (event === 'changed') received.push(data as ChangePayload)
    })

    await graph.createNode('equipment', randomUUID(), { name: 'wok' })

    const changed = await waitFor(() => received.find((e) => e.entityTypeKey === 'equipment'))
    expect(changed.entityTypeKey).toBe('equipment')
  })

  test('on a dropped LISTEN connection, the hub tells every subscriber offline then resync once it reconnects', async () => {
    const tenantId = randomUUID()

    listener = new ChangeListener(env.DATABASE_URL, 50)
    await listener.start()
    const hub = getEventHub(listener)

    const events: string[] = []
    hub.subscribe(tenantId, (event) => {
      events.push(event)
    })

    const pid = listener.processId
    expect(pid).not.toBeNull()
    await pool.query('SELECT pg_terminate_backend($1)', [pid])

    await waitFor(() => (events.includes('offline') ? true : undefined))
    await waitFor(() => (events.filter((e) => e === 'resync').length > 0 ? true : undefined), 5000)
    expect(events[0]).toBe('offline')
    expect(events).toContain('resync')
  })

  test('GET /events requires a session, a tenantId, and membership in that tenant', async () => {
    const owner = await setUpOwner()
    const cookie = await login(owner.email, owner.password)

    // Item 3.18: this test's own environment is local mode, so "no
    // cookie" resolves to the local actor rather than failing outright —
    // but that actor still isn't a member of this other, freshly created
    // owner's business, so the request still fails, just on the
    // membership check (403) rather than having no actor at all (401).
    // Ensuring the sentinel exists first makes this deterministic under
    // full-suite parallelism (see tests/auth.test.ts's own comment on the
    // same pattern).
    await ensureLocalOwnerUser(db)
    const noSession = await app.request(`/events?tenantId=${owner.businessId}`)
    expect(noSession.status).toBe(403)

    const noTenant = await app.request('/events', { headers: { cookie } })
    expect(noTenant.status).toBe(400)

    const notAMember = await app.request(`/events?tenantId=${randomUUID()}`, { headers: { cookie } })
    expect(notAMember.status).toBe(403)

    const ok = await app.request(`/events?tenantId=${owner.businessId}`, { headers: { cookie } })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toContain('text/event-stream')
    // Cancelling immediately aborts the server-side loop (StreamingApi's
    // cancel callback calls stream.abort()) rather than leaving it
    // running for its 15-second keepalive tick.
    await ok.body?.getReader().cancel()
  })
})
