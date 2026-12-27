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
