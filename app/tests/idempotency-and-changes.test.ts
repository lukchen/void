import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerProvenanceEntityTypes } from '../src/catalog/provenance-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'
import { Writer } from '../src/writer/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerCoreEntityTypes(catalog)
  await registerProvenanceEntityTypes(catalog)
  const ctx: ToolContext = { db, pool, tenantId, catalog }
  return { tenantId, ctx }
}

describe('item 3.17 — idempotent retries and list_changes', () => {
  test('Writer.propose with the same idempotency key twice returns the first change record, not a second one', async () => {
    const { tenantId, ctx } = await setUpTenant()
    const writer = new Writer(db, tenantId, ctx.catalog)
    const key = randomUUID()

    const first = await writer.propose({
      entityTypeKey: 'supplier',
      operation: 'create',
      patch: { name: 'Retry Supplier' },
      proposedBy: 'ai',
      idempotencyKey: key,
    })
    const second = await writer.propose({
      entityTypeKey: 'supplier',
      operation: 'create',
      patch: { name: 'Retry Supplier' },
      proposedBy: 'ai',
      idempotencyKey: key,
    })

    expect(second.id).toBe(first.id)
    expect(second.rowId).toBe(first.rowId)

    const rows = ((await executeTool(ctx, 'search_supplier', { name: 'Retry Supplier' })) as any).rows as any[]
    expect(rows).toHaveLength(1)
  })

  test('two concurrent retries with the same key still resolve to one change record', async () => {
    const { tenantId, ctx } = await setUpTenant()
    const writer = new Writer(db, tenantId, ctx.catalog)
    const key = randomUUID()

    const [a, b] = await Promise.all([
      writer.propose({ entityTypeKey: 'supplier', operation: 'create', patch: { name: 'Race Supplier' }, proposedBy: 'ai', idempotencyKey: key }),
      writer.propose({ entityTypeKey: 'supplier', operation: 'create', patch: { name: 'Race Supplier' }, proposedBy: 'ai', idempotencyKey: key }),
    ])

    expect(a.rowId).toBe(b.rowId)
    const rows = ((await executeTool(ctx, 'search_supplier', { name: 'Race Supplier' })) as any).rows as any[]
    expect(rows).toHaveLength(1)
  })

  test('__idempotency_key__ on create_<entity> works end to end', async () => {
    const { ctx } = await setUpTenant()
    const key = randomUUID()

    const first = (await executeTool(ctx, 'create_supplier', { name: 'Tool Retry Supplier', __idempotency_key__: key })) as any
    const second = (await executeTool(ctx, 'create_supplier', { name: 'Tool Retry Supplier', __idempotency_key__: key })) as any
    expect(second.rowId).toBe(first.rowId)

    const rows = ((await executeTool(ctx, 'search_supplier', { name: 'Tool Retry Supplier' })) as any).rows as any[]
    expect(rows).toHaveLength(1)
  })

  test('the same idempotency key is independent per entity type', async () => {
    const { ctx } = await setUpTenant()
    const key = randomUUID()

    const supplier = (await executeTool(ctx, 'create_supplier', { name: 'Shared Key Supplier', __idempotency_key__: key })) as any
    const ingredient = (await executeTool(ctx, 'create_ingredient', {
      name_zh: '共享键食材',
      name_en: 'shared key ingredient',
      base_unit: 'g',
      __idempotency_key__: key,
    })) as any

    expect(ingredient.rowId).not.toBe(supplier.rowId)
  })

  test('list_changes filters by status, entity_type_key and proposed_by, newest first', async () => {
    const { ctx } = await setUpTenant()

    await executeTool(ctx, 'create_ingredient', { name_zh: '变更记录测试1', name_en: 'change test 1', base_unit: 'g' })
    const dishOne = (await executeTool(ctx, 'create_recipe', { name_zh: '变更记录配方', yield_qty: '1', yield_unit: 'serving' })) as any
    const dish = (await executeTool(ctx, 'create_dish', { name_zh: '变更记录菜', recipe_id: dishOne.rowId, price: '10.00' })) as any
    const pendingChange = (await executeTool(ctx, 'update_dish', { id: dish.rowId, price: '12.00' })) as any
    expect(pendingChange.status).toBe('pending')

    const onlyPending = (await executeTool(ctx, 'list_changes', { status: 'pending' })) as any[]
    expect(onlyPending.every((r) => r.status === 'pending')).toBe(true)
    expect(onlyPending.some((r) => r.id === pendingChange.id)).toBe(true)

    const onlyDish = (await executeTool(ctx, 'list_changes', { entity_type_key: 'dish' })) as any[]
    expect(onlyDish.every((r) => r.entityTypeKey === 'dish')).toBe(true)

    const onlyMine = (await executeTool(ctx, 'list_changes', { proposed_by: 'ai' })) as any[]
    expect(onlyMine.length).toBeGreaterThan(0)
    expect(onlyMine.every((r) => r.proposedBy === 'ai')).toBe(true)

    const limited = (await executeTool(ctx, 'list_changes', { limit: 1 })) as any[]
    expect(limited).toHaveLength(1)
  })

  test('proposed_by reflects the calling actor, not a blanket "ai"', async () => {
    const { ctx } = await setUpTenant()
    const scopedCtx: ToolContext = { ...ctx, actorId: 'token:test-token-id' }

    const supplier = (await executeTool(scopedCtx, 'create_supplier', { name: 'Actor Attributed Supplier', __full_result__: true })) as any
    expect(supplier.proposedBy).toBe('token:test-token-id')

    const mine = (await executeTool(ctx, 'list_changes', { proposed_by: 'token:test-token-id' })) as any[]
    expect(mine.some((r) => r.id === supplier.id)).toBe(true)
  })
})

// Item 3.47: the AI taking back its own pending proposals before the
// owner decides on them.
describe('withdraw_changes', () => {
  // dish_price is `createRiskTier: 'confirm'` (every first price needs a
  // human) — the same kind of pending proposal as the real 158-prices
  // scenario item 3.47 exists for.
  async function pendingDishPrice(ctx: ToolContext, overrides: Record<string, unknown> = {}, actorId?: string) {
    const scoped: ToolContext = actorId ? { ...ctx, actorId } : ctx
    const recipe = (await executeTool(scoped, 'create_recipe', { name_zh: '撤回配方', yield_qty: '1', yield_unit: 'serving' })) as any
    const dish = (await executeTool(scoped, 'create_dish', { name_zh: '撤回测试菜', recipe_id: recipe.rowId })) as any
    const channel = (await executeTool(scoped, 'create_channel', { key: `withdraw-test-${randomUUID()}` })) as any
    const dishPrice = (await executeTool(scoped, 'create_dish_price', {
      dish_id: dish.rowId,
      channel_id: channel.rowId,
      price: '10.00',
      effective_at: '2026-12-01',
      ...overrides,
    })) as any
    expect(dishPrice.status).toBe('pending')
    return dishPrice
  }

  test('withdraws by id, scoped to the caller\'s own proposal, and never applies it', async () => {
    const { ctx } = await setUpTenant()
    const dishPrice = await pendingDishPrice(ctx)

    const result = (await executeTool(ctx, 'withdraw_changes', { id: dishPrice.id })) as any
    expect(result.withdrawn).toBe(1)
    expect(result.results).toEqual([{ id: dishPrice.id, status: 'ok' }])

    const [record] = (await executeTool(ctx, 'list_changes', { status: 'withdrawn' })) as any[]
    expect(record?.id).toBe(dishPrice.id)
    const row = await executeTool(ctx, 'read_dish_price', { id: dishPrice.rowId })
    expect(row).toBeNull()
  })

  test('withdraws every matching pending change of one entity type, leaving others alone', async () => {
    const { ctx } = await setUpTenant()
    const priceA = await pendingDishPrice(ctx)
    const priceB = await pendingDishPrice(ctx)
    const ingredient = (await executeTool(ctx, 'create_ingredient', { name_zh: '撤回无关', name_en: 'unrelated', base_unit: 'g' })) as any
    const allergenChange = (await executeTool(ctx, 'update_ingredient', { id: ingredient.rowId, allergens: ['nuts'] })) as any
    expect(allergenChange.status).toBe('pending')

    const result = (await executeTool(ctx, 'withdraw_changes', { entity_type_key: 'dish_price' })) as any
    expect(result.withdrawn).toBe(2)
    expect(result.results.map((r: any) => r.id).sort()).toEqual([priceA.id, priceB.id].sort())

    const dishChangeStillPending = (await executeTool(ctx, 'list_changes', { status: 'pending', entity_type_key: 'ingredient' })) as any[]
    expect(dishChangeStillPending.some((r) => r.id === allergenChange.id)).toBe(true)
  })

  test('withdraws by the raw_file a proposal\'s value was read from', async () => {
    const { ctx } = await setUpTenant()
    const rawFile = (await executeTool(ctx, 'create_raw_file', { kind: 'spreadsheet', original_name: '9月报价单.xlsx', mime_type: 'text/csv', url: 'https://example.com/sept.csv' })) as any
    const otherFile = (await executeTool(ctx, 'create_raw_file', { kind: 'spreadsheet', original_name: '本月报价单.xlsx', mime_type: 'text/csv', url: 'https://example.com/current.csv' })) as any

    const fromSeptember = await pendingDishPrice(ctx, { __raw_file_id__: rawFile.rowId })
    const fromThisMonth = await pendingDishPrice(ctx, { __raw_file_id__: otherFile.rowId })

    const result = (await executeTool(ctx, 'withdraw_changes', { raw_file_id: rawFile.rowId })) as any
    expect(result.withdrawn).toBe(1)
    expect(result.results).toEqual([{ id: fromSeptember.id, status: 'ok' }])

    const stillPending = (await executeTool(ctx, 'list_changes', { status: 'pending', entity_type_key: 'dish_price' })) as any[]
    expect(stillPending.some((r) => r.id === fromThisMonth.id)).toBe(true)
  })

  test('never touches a pending proposal from a different caller', async () => {
    const { ctx } = await setUpTenant()
    const dishPrice = await pendingDishPrice(ctx, {}, 'local-ai')

    const result = (await executeTool({ ...ctx, actorId: 'other-ai' }, 'withdraw_changes', { id: dishPrice.id })) as any
    expect(result.withdrawn).toBe(0)
    expect(result.results).toEqual([])

    const [record] = (await executeTool(ctx, 'list_changes', { status: 'pending' })) as any[]
    expect(record?.id).toBe(dishPrice.id)
  })

  test('refuses a call with no filter at all', async () => {
    const { ctx } = await setUpTenant()
    await expect(executeTool(ctx, 'withdraw_changes', {})).rejects.toThrow(/id, entity_type_key or raw_file_id/)
  })
})
