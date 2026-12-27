import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { afterAll, describe, expect, test } from 'vitest'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { LocalAiSetupError } from '../src/mcp/local-ai.js'
import { createMcpServer } from '../src/mcp/server.js'

afterAll(async () => {
  await pool.end()
})

async function createBusiness(name: string) {
  const { businessId } = await createBusinessWithFirstStore(db, { businessName: name, storeName: `${name} Main`, timezone: 'America/New_York' })
  return businessId
}

// One connection kept open throughout, like an AI app nobody restarts;
// `current.tenantId` is what the owner does in the browser meanwhile.
async function openConnection() {
  const current: { tenantId: string | null } = { tenantId: null }
  const server = createMcpServer(async () => {
    if (!current.tenantId) throw new LocalAiSetupError('No business exists yet. Open Void in a browser and finish setup first.')
    return { db, pool, tenantId: current.tenantId, catalog: new Catalog(db, current.tenantId), actorId: 'local-ai' }
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test-client', version: '0.0.1' })
  let listChanges = 0
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => void listChanges++)
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args })
    const texts = (result.content as { text: string }[]).map((c) => c.text)
    return { isError: Boolean(result.isError), text: texts[0]!, note: texts[1] }
  }
  return { current, client, call, listChanges: () => listChanges }
}

describe('item 3.30 — the AI connection follows the current business', () => {
  test('before setup every tool says what to do; after setup the same connection just works', async () => {
    const { current, client, call } = await openConnection()
    const before = await client.listTools()
    expect(before.tools.map((t) => t.name)).toContain('get_connection')
    const refused = await call('search_store')
    expect(refused).toMatchObject({ isError: true })
    expect(refused.text).toContain('finish setup')

    current.tenantId = await createBusiness('First')
    const connection = JSON.parse((await call('get_connection')).text)
    expect(connection.business.name).toBe('First')
    expect(connection.stores.map((s: { name: string }) => s.name)).toEqual(['First Main'])
    expect((await client.listTools()).tools.map((t) => t.name)).toContain('create_ingredient')
  })

  test('switching business: the next call acts on the new one, says so once, and announces the new tool list', async () => {
    const { current, call, listChanges } = await openConnection()
    const [a, b] = [await createBusiness('A'), await createBusiness('B')]
    current.tenantId = a
    await call('create_supplier', { name: 'Only in A' })

    current.tenantId = b
    const first = await call('search_supplier')
    expect(first.text).not.toContain('Only in A')
    expect(first.note).toContain('now connected to the business "B"')
    expect(first.note).toContain('"A"')
    expect(listChanges()).toBe(1)
    expect((await call('search_supplier')).note).toBeUndefined()
  })

  test('a business that is gone is reported, not answered with "no entity type"', async () => {
    const { current, call } = await openConnection()
    current.tenantId = await createBusiness('Gone')
    await call('get_connection')
    current.tenantId = null
    expect((await call('search_store')).text).toContain('finish setup')

    current.tenantId = randomUUID()
    expect((await call('get_connection')).text).toContain('no longer exists')
  })
})
