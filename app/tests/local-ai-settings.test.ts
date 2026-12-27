import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { and, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { ensureLocalOwnerUser, resolveLocalModeUser } from '../src/auth/local-owner.js'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { businesses, memberships } from '../src/db/business-schema.js'
import { db, pool } from '../src/db/client.js'
import { app } from '../src/index.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

// Created memberships are removed in afterEach below — left dangling,
// they'd keep counting as "a real business this actor owns" for every
// other local-mode test (and every other local-mode user of this same
// dev database) long after this file finishes.
const createdMemberships: Array<{ tenantId: string; userId: string }> = []

async function setUpLocalOwnedBusiness() {
  await ensureLocalOwnerUser(db)
  const actor = await resolveLocalModeUser(db)
  if (!actor) throw new Error('expected local mode to resolve to some actor')
  const { businessId } = await createBusinessWithFirstStore(db, {
    businessName: `Local AI Settings Test ${randomUUID()}`,
    storeName: 'Main',
    timezone: 'America/New_York',
  })
  await db.insert(memberships).values({ tenantId: businessId, userId: actor.userId, role: 'owner' })
  createdMemberships.push({ tenantId: businessId, userId: actor.userId })
  return { tenantId: businessId, userId: actor.userId }
}

async function asJson(response: Response): Promise<any> {
  return response.json()
}

const HOST_HEADER = { host: 'localhost:3000' }

describe('item 3.19 — /settings/local-ai/* (owner-only, local-mode-only)', () => {
  let appDataDir: string
  let originalAppData: string | undefined

  beforeEach(async () => {
    appDataDir = await mkdtemp(join(tmpdir(), 'void-settings-local-ai-'))
    originalAppData = process.env.APPDATA
    process.env.APPDATA = appDataDir
  })

  afterEach(async () => {
    if (originalAppData === undefined) delete process.env.APPDATA
    else process.env.APPDATA = originalAppData
    await rm(appDataDir, { recursive: true, force: true })

    while (createdMemberships.length > 0) {
      const membership = createdMemberships.pop()!
      await db.delete(memberships).where(and(eq(memberships.tenantId, membership.tenantId), eq(memberships.userId, membership.userId)))
    }
  })

  // connectClaudeDesktop/disconnectClaudeDesktop (as index.ts calls them,
  // with no platform override) use process.platform — only win32/darwin
  // have a config path to write at all; CI runs on Linux, where the
  // right, user-visible behaviour is a graceful 400, not a crash.
  const osSupportsClaudeDesktop = process.platform === 'win32' || process.platform === 'darwin'

  test('status starts out not connected; on an unsupported OS, connect fails gracefully instead of writing anything', async () => {
    const { tenantId } = await setUpLocalOwnedBusiness()
    const headers = { ...HOST_HEADER, 'x-tenant-id': tenantId }

    const before = await app.request('/settings/local-ai/status', { headers })
    expect(before.status).toBe(200)
    expect((await asJson(before)).connected).toBe(false)

    if (!osSupportsClaudeDesktop) {
      const response = await app.request('/settings/local-ai/connect', { method: 'POST', headers })
      expect(response.status).toBe(400)
      return
    }

    const connectResponse = await app.request('/settings/local-ai/connect', { method: 'POST', headers })
    expect(connectResponse.status).toBe(200)
    const { configPath } = await asJson(connectResponse)
    expect(typeof configPath).toBe('string')

    // The config file now has the void entry, but that alone isn't
    // "connected" yet — only stdio.ts's own successful handshake sets
    // localAiLastConnectedAt. Simulate that handshake directly, the way
    // mcp.test.ts simulates an owner's HTTP-side approval for a Writer
    // test — stdio.ts itself is covered separately (tests/mcp-session.test.ts).
    await db.update(businesses).set({ localAiLastConnectedAt: new Date() }).where(eq(businesses.id, tenantId))

    const after = await app.request('/settings/local-ai/status', { headers })
    expect((await asJson(after)).connected).toBe(true)

    const disconnectResponse = await app.request('/settings/local-ai/disconnect', { method: 'POST', headers })
    expect(disconnectResponse.status).toBe(200)
  })

  test('with several businesses, the one chosen in Settings is the one the AI uses, from the next call on (item 3.30)', async () => {
    const first = await setUpLocalOwnedBusiness()
    const second = await setUpLocalOwnedBusiness()
    const choose = (tenantId: string) =>
      app.request('/settings/local-ai/use-this-business', { method: 'POST', headers: { ...HOST_HEADER, 'x-tenant-id': tenantId } })
    const aiBusinessId = async () => {
      const response = await app.request('/settings/local-ai/status', { headers: { ...HOST_HEADER, 'x-tenant-id': first.tenantId } })
      return (await asJson(response)).aiBusiness?.id
    }

    expect((await choose(first.tenantId)).status).toBe(200)
    expect(await aiBusinessId()).toBe(first.tenantId)
    expect((await choose(second.tenantId)).status).toBe(200)
    expect(await aiBusinessId()).toBe(second.tenantId)
  })

  test('an actor whose membership in this tenant is staff, not owner, cannot connect Claude Desktop', async () => {
    const { tenantId } = await setUpLocalOwnedBusiness()
    const headers = { ...HOST_HEADER, 'x-tenant-id': tenantId }

    // Local mode has no separate "staff" identity of its own — 3.19 only
    // adds owner-only endpoints — so requireOwner's rejection is
    // exercised directly at the membership-role level instead.
    await db.update(memberships).set({ role: 'staff' }).where(eq(memberships.tenantId, tenantId))
    const response = await app.request('/settings/local-ai/connect', { method: 'POST', headers })
    expect(response.status).toBe(403)
  })

  test('rejects when not local mode — simulated by a non-loopback Host, same guard item 3.18 already enforces', async () => {
    const { tenantId } = await setUpLocalOwnedBusiness()
    const response = await app.request('/settings/local-ai/connect', {
      method: 'POST',
      headers: { 'x-tenant-id': tenantId, host: 'evil.example.com' },
    })
    // The Host/Origin guard (item 3.18) itself returns 403 first, before
    // this endpoint's own local-mode check would ever run — either way,
    // it never proceeds to writing a config file over a non-local-mode
    // connection.
    expect(response.status).toBe(403)
  })
})
