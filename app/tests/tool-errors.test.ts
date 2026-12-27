import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createApiToken } from '../src/auth/token-service.js'
import { initialiseBusiness } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { app } from '../src/index.js'
import { createMcpServer } from '../src/mcp/server.js'
import { executeTool, ToolError, type ToolContext } from '../src/tools/execute.js'
import type { BatchRowResult } from '../src/tools/batch.js'

// Item 3.22: "Errors an AI and a person can act on." Three failures were
// observed in the kitchen over MCP: an unknown field reaching the DB
// layer as `"source" is not a column of this entity type`, allergens
// sent as the text the tool schema asked for crashing Drizzle's array
// serializer (`value.map is not a function`), and raw constraint names.
// This file proves all three are now a clean ToolError, over both HTTP
// and MCP, with no constraint name or JS error text ever reaching the
// caller.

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
    businessName: 'Tool Errors Test Co',
    timezone: 'America/New_York',
    storeName: 'Main',
    ownerEmail: email,
    ownerPassword: password,
  })
  const token = await createApiToken(db, result.businessId, result.ownerId, 'test token')
  return { ...result, email, password, tokenId: token.id }
}

function ctxFor(tenantId: string): ToolContext {
  return { db, pool, tenantId, catalog: new Catalog(db, tenantId) }
}

async function login(email: string, password: string): Promise<string> {
  const response = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  expect(response.status).toBe(200)
  const setCookie = response.headers.get('set-cookie')
  if (!setCookie) throw new Error('no set-cookie header')
  const match = /void_session=([^;]+)/.exec(setCookie)
  if (!match) throw new Error('no void_session cookie in set-cookie header')
  return `void_session=${match[1]}`
}

async function connectedClient(tenantId: string, actorId: string) {
  const catalog = new Catalog(db, tenantId)
  const server = createMcpServer(async () => ({ db, pool, tenantId, catalog, actorId }))
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test-client', version: '0.0.1' })
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
  return client
}

function mcpText(result: Awaited<ReturnType<Client['callTool']>>): string {
  return (result.content as any[])[0].text as string
}

async function createIngredient(ctx: ToolContext, overrides: Record<string, unknown> = {}) {
  return executeTool(ctx, 'create_ingredient', { name_zh: '测试原料', base_unit: 'kg', ...overrides })
}

describe('item 3.22 — catalog-driven input validation', () => {
  test('an unknown field is rejected, naming the field and listing the valid ones', async () => {
    const { businessId } = await setUpOwner()
    const ctx = ctxFor(businessId)

    await expect(createIngredient(ctx, { source: 'invoice' })).rejects.toThrow(ToolError)
    await expect(createIngredient(ctx, { source: 'invoice' })).rejects.toThrow(/"source" is not a field on "ingredient"/)
    await expect(createIngredient(ctx, { source: 'invoice' })).rejects.toThrow(/name_zh/) // one of the valid fields, named
  })

  test('allergens must be a list of text, not the string the old tool schema asked for — and a list now works', async () => {
    const { businessId } = await setUpOwner()
    const ctx = ctxFor(businessId)

    // The exact shape of the original bug: allergens sent as a string.
    await expect(createIngredient(ctx, { allergens: 'soy' })).rejects.toThrow(/"allergens" must be a list of text values/)

    const record = (await createIngredient(ctx, { allergens: ['soy', 'wheat'] })) as any
    const read = (await executeTool(ctx, 'read_ingredient', { id: record.rowId })) as any
    expect(read.allergens).toEqual(['soy', 'wheat'])
  })

  test('a non-text entry in an array field is also rejected', async () => {
    const { businessId } = await setUpOwner()
    const ctx = ctxFor(businessId)
    await expect(createIngredient(ctx, { allergens: ['soy', 42] })).rejects.toThrow(/"allergens" must be a list of text values/)
  })

  test('a money/quantity field must be an exact decimal string, not a float (rule 1)', async () => {
    const { businessId } = await setUpOwner()
    const ctx = ctxFor(businessId)
    const recipe = (await executeTool(ctx, 'create_recipe', { name_zh: '测试配方', yield_qty: '1', yield_unit: 'serving' })) as any

    await expect(executeTool(ctx, 'create_dish', { name_zh: '测试菜', recipe_id: recipe.rowId, price: 10 })).rejects.toThrow(
      /"price" must be a decimal string like "3.00"/,
    )

    const dish = (await executeTool(ctx, 'create_dish', { name_zh: '测试菜', recipe_id: recipe.rowId, price: '10.00' })) as any
    expect(dish.status).toBe('approved')
  })

  test('a ref field must be a non-empty string, naming which entity type it points to', async () => {
    const { businessId } = await setUpOwner()
    const ctx = ctxFor(businessId)
    const recipe = (await executeTool(ctx, 'create_recipe', { name_zh: '测试配方2', yield_qty: '1', yield_unit: 'serving' })) as any
    await expect(
      executeTool(ctx, 'create_dish', { name_zh: '测试菜2', recipe_id: 123, price: '10.00' }),
    ).rejects.toThrow(/"recipe_id" must be the id of a "recipe"/)
    void recipe
  })

  test('update validates only the fields actually sent, not the whole entity', async () => {
    const { businessId } = await setUpOwner()
    const ctx = ctxFor(businessId)
    const record = (await createIngredient(ctx)) as any

    await expect(executeTool(ctx, 'update_ingredient', { id: record.rowId, allergens: 'soy' })).rejects.toThrow(
      /"allergens" must be a list of text values/,
    )
    await expect(executeTool(ctx, 'update_ingredient', { id: record.rowId, made_up_field: 'x' })).rejects.toThrow(
      /"made_up_field" is not a field on "ingredient"/,
    )
  })
})

describe('item 3.22 — constraint-violation translation', () => {
  test('re-importing the same order is reported in plain language, not the constraint name', async () => {
    const { businessId, storeId } = await setUpOwner()
    const ctx = ctxFor(businessId)
    const channel = (await executeTool(ctx, 'create_channel', { key: 'doordash' })) as any

    const orderInput = {
      channel_id: channel.rowId,
      ordered_at: new Date().toISOString(),
      store_id: storeId,
      platform_order_id: 'DD-12345',
    }
    const first = (await executeTool(ctx, 'create_order', orderInput)) as any
    expect(first.status).toBe('approved')

    await expect(executeTool(ctx, 'create_order', orderInput)).rejects.toThrow(/already imported/)
    await expect(executeTool(ctx, 'create_order', orderInput)).rejects.not.toThrow(/orders_store_channel_platform_order_id_unique/)
  })

  test('a recipe line needs exactly one of ingredient or sub-recipe, in plain language', async () => {
    const { businessId } = await setUpOwner()
    const ctx = ctxFor(businessId)
    const recipe = (await executeTool(ctx, 'create_recipe', { name_zh: '测试配方3', yield_qty: '1', yield_unit: 'serving' })) as any

    await expect(
      executeTool(ctx, 'create_recipe_line', { recipe_id: recipe.rowId, quantity: '1', unit: 'kg' }),
    ).rejects.toThrow(/needs either an ingredient or a sub-recipe/)

    const ingredient = (await createIngredient(ctx)) as any
    await expect(
      executeTool(ctx, 'create_recipe_line', {
        recipe_id: recipe.rowId,
        ingredient_id: ingredient.rowId,
        sub_recipe_id: recipe.rowId,
        quantity: '1',
        unit: 'kg',
      }),
    ).rejects.toThrow(/needs either an ingredient or a sub-recipe/)
  })

  test('no raw Postgres error ever reaches the caller — not a TypeError, not a constraint name, not a stack trace', async () => {
    const { businessId, storeId } = await setUpOwner()
    const ctx = ctxFor(businessId)
    const channel = (await executeTool(ctx, 'create_channel', { key: 'uber-eats' })) as any
    const orderInput = {
      channel_id: channel.rowId,
      ordered_at: new Date().toISOString(),
      store_id: storeId,
      platform_order_id: 'UE-1',
    }
    await executeTool(ctx, 'create_order', orderInput)

    try {
      await executeTool(ctx, 'create_order', orderInput)
      expect.unreachable('expected create_order to throw on the re-import')
    } catch (error) {
      expect(error).toBeInstanceOf(ToolError)
      const message = (error as ToolError).message
      expect(message).not.toMatch(/constraint/i)
      expect(message).not.toMatch(/TypeError/)
      expect(message).not.toMatch(/at Object\.|at async|\.ts:\d+/) // no stack trace text
    }
  })
})

describe('item 3.22 — batch_create gets the same treatment, per row', () => {
  test('one bad row fails with a clear message; the rest of the batch still succeeds', async () => {
    const { businessId } = await setUpOwner()
    const ctx = ctxFor(businessId)
    const { executeBatchCreate } = await import('../src/tools/batch.js')

    const results = await executeBatchCreate(ctx, {
      entity_type_key: 'ingredient',
      rows: [
        { name_zh: '原料一', base_unit: 'kg' },
        { name_zh: '原料二', base_unit: 'kg', allergens: 'soy' }, // the bad row
        { name_zh: '原料三', base_unit: 'kg' },
      ],
    })

    expect(results).toHaveLength(3)
    expect(results[0]!.status).toBe('approved')
    expect(results[1]!.status).toBe('error')
    expect(results[1]!.error).toMatch(/"allergens" must be a list of text values/)
    expect(results[2]!.status).toBe('approved')
  })
})

describe('item 3.22 — tested over both surfaces', () => {
  test('HTTP: a bad allergens shape returns 400 with a clear message, no stack trace', async () => {
    const owner = await setUpOwner()
    const cookie = await login(owner.email, owner.password)

    const response = await app.request('/tools/create_ingredient', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ name_zh: '测试原料', base_unit: 'kg', allergens: 'soy' }),
    })
    expect(response.status).toBe(400)
    const body = (await response.json()) as any
    expect(body.error).toMatch(/"allergens" must be a list of text values/)
    expect(body.error).not.toMatch(/at Object\.|at async|\.ts:\d+/)
  })

  test('HTTP: re-importing an order is translated, not the raw constraint name', async () => {
    const owner = await setUpOwner()
    const cookie = await login(owner.email, owner.password)
    const headers = { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' }

    const channelResponse = await app.request('/tools/create_channel', {
      method: 'POST',
      headers,
      body: JSON.stringify({ key: 'grubhub' }),
    })
    const channel = ((await channelResponse.json()) as any).result

    const orderBody = JSON.stringify({
      channel_id: channel.rowId,
      ordered_at: new Date().toISOString(),
      store_id: owner.storeId,
      platform_order_id: 'GH-1',
    })
    const firstOrder = await app.request('/tools/create_order', { method: 'POST', headers, body: orderBody })
    expect(firstOrder.status).toBe(200)

    const secondOrder = await app.request('/tools/create_order', { method: 'POST', headers, body: orderBody })
    expect(secondOrder.status).toBe(400)
    const body = (await secondOrder.json()) as any
    expect(body.error).toMatch(/already imported/)
    expect(body.error).not.toMatch(/orders_store_channel_platform_order_id_unique/)
  })

  test('MCP: an unknown field and a bad allergens shape both come back as a clean tool error, not a crash', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)

    const unknownField = await client.callTool({
      name: 'create_ingredient',
      arguments: { name_zh: '测试原料', base_unit: 'kg', source: 'invoice' },
    })
    expect(unknownField.isError).toBe(true)
    expect(mcpText(unknownField)).toMatch(/"source" is not a field on "ingredient"/)

    const badAllergens = await client.callTool({
      name: 'create_ingredient',
      arguments: { name_zh: '测试原料', base_unit: 'kg', allergens: 'soy' },
    })
    expect(badAllergens.isError).toBe(true)
    expect(mcpText(badAllergens)).toMatch(/"allergens" must be a list of text values/)
    expect(mcpText(badAllergens)).not.toMatch(/TypeError|value\.map/)

    const goodAllergens = await client.callTool({
      name: 'create_ingredient',
      arguments: { name_zh: '测试原料2', base_unit: 'kg', allergens: ['soy', 'wheat'] },
    })
    expect(goodAllergens.isError).toBeFalsy()
  })
})
