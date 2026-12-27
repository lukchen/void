import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { createDatabaseCheck, DATABASE_BEHIND_MESSAGE, DatabaseBehindError, isDatabaseBehind, latestMigration } from '../src/db/migration-state.js'
import { createMcpServer } from '../src/mcp/server.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

describe('item 3.46 — the database is behind the code', () => {
  test('a migrated database is current; one newer migration in the code makes it behind', async () => {
    expect(await isDatabaseBehind(pool, latestMigration())).toBe(false)
    expect(await isDatabaseBehind(pool, latestMigration() + 1)).toBe(true)
  })

  test('a database that was never migrated is behind', async () => {
    const empty = { query: vi.fn().mockResolvedValue({ rows: [{ present: false }] }) }
    expect(await isDatabaseBehind(empty as never, 1)).toBe(true)
  })

  test('asks again until the database is current, then never again', async () => {
    let applied = 1
    const query = vi.fn(async (sql: string) => ({ rows: [sql.includes('to_regclass') ? { present: true } : { applied: String(applied) }] }))
    const check = createDatabaseCheck({ query } as never, 2)
    await expect(check()).rejects.toThrow(DatabaseBehindError)
    applied = 2
    await check()
    const asked = query.mock.calls.length
    await check()
    expect(query.mock.calls.length).toBe(asked)
  })

  test('every AI tool gives the same message in both languages, and works once Void was started', async () => {
    const { businessId } = await createBusinessWithFirstStore(db, { businessName: 'Behind', storeName: 'Main', timezone: 'America/New_York' })
    let latest = latestMigration() + 1
    const server = createMcpServer(async () => {
      await createDatabaseCheck(pool, latest)()
      return { db, pool, tenantId: businessId, catalog: new Catalog(db, businessId), actorId: 'local-ai' }
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test-client', version: '0.0.1' })
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])

    // The names an AI would know from before the update.
    latest = latestMigration()
    const names = (await client.listTools()).tools.map((tool) => tool.name)
    expect(names.length).toBeGreaterThan(50)

    latest = latestMigration() + 1
    expect((await client.listTools()).tools.length).toBeGreaterThan(0)
    for (const name of names) {
      const result = await client.callTool({ name, arguments: {} })
      expect(result, name).toMatchObject({ isError: true, content: [{ type: 'text', text: DATABASE_BEHIND_MESSAGE }] })
    }
    expect(DATABASE_BEHIND_MESSAGE).toContain('启动一次 Void')
    expect(DATABASE_BEHIND_MESSAGE).toContain('start Void once')

    latest = latestMigration()
    expect((await client.callTool({ name: 'get_connection', arguments: {} })).isError).toBeFalsy()
  })
})
