import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { resolveLocalModeUser } from '../src/auth/local-owner.js'
import { createApiToken } from '../src/auth/token-service.js'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { memberships } from '../src/db/business-schema.js'
import { db, pool } from '../src/db/client.js'
import { LocalAiSetupError } from '../src/mcp/local-ai.js'
import { McpSessionError, resolveMcpSession } from '../src/mcp/session.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpBusiness(ownerId: string) {
  const { businessId } = await createBusinessWithFirstStore(db, {
    businessName: `MCP Session Test ${randomUUID()}`,
    storeName: 'Main',
    timezone: 'America/New_York',
  })
  await db.insert(memberships).values({ tenantId: businessId, userId: ownerId, role: 'owner' })
  return businessId
}

describe('item 3.19 — resolveMcpSession', () => {
  test('a valid token always wins, local mode or not — the business is fixed by the token (3.17)', async () => {
    const actor = await resolveLocalModeUser(db)
    if (!actor) throw new Error('expected local mode to resolve to some actor')
    const tenantId = await setUpBusiness(actor.userId)
    const token = await createApiToken(db, tenantId, actor.userId, 'session test')

    const session = await resolveMcpSession(db, token.token)
    expect(session).toEqual({ tenantId, actorId: `token:${token.id}` })

    await db.delete(memberships).where(eq(memberships.tenantId, tenantId))
  })

  test('an invalid token refuses even in local mode — a bad token is never silently dropped to local fallback', async () => {
    await expect(resolveMcpSession(db, 'not-a-real-token')).rejects.toThrow(McpSessionError)
  })

  // The exact 0/1/2+ business count for whichever actor local mode
  // resolves to isn't controllable here — other test files create and
  // remove real businesses for that same shared actor concurrently (see
  // src/mcp/local-ai.ts's own pickLocalAiTenant unit tests for the
  // deterministic version of this logic). What's verifiable here,
  // regardless of that ambient count, is that no token really does
  // delegate to local resolution rather than refusing outright for lack
  // of a token — it either succeeds as the local AI, or fails with
  // local-ai.ts's own instructive error, never with "VOID_API_TOKEN is
  // not set" (this test's own environment is local mode).
  test('no token, local mode — delegates to local resolution rather than refusing for lack of a token', async () => {
    try {
      const session = await resolveMcpSession(db, undefined)
      expect(session.actorId).toBe('local-ai')
    } catch (error) {
      expect(error).toBeInstanceOf(LocalAiSetupError)
    }
  })
})
