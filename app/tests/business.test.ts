import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { initialiseBusiness, syncCatalogDefaults } from '../src/business/service.js'
import { verifyPassword } from '../src/auth/password.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { memberships, users } from '../src/db/business-schema.js'
import { catalogFields } from '../src/db/catalog-schema.js'
import { expenses, ingredients, orders } from '../src/db/core-schema.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'
import { generateToolDefinitions } from '../src/tools/generate.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function ctxFor(tenantId: string): Promise<ToolContext> {
  return { db, pool, tenantId, catalog: new Catalog(db, tenantId) }
}

describe('item 3.6 — businesses, stores and users', () => {
  test('one call creates a business, its first store and an owner, and registers the catalog', async () => {
    const result = await initialiseBusiness(db, {
      businessName: '测试餐厅',
      timezone: 'America/New_York',
      storeName: '主店',
      ownerEmail: `owner-${randomUUID()}@example.com`,
      ownerPassword: 'correct horse battery staple',
    })

    expect(result.businessId).toBeTruthy()
    expect(result.storeId).toBeTruthy()
    expect(result.ownerId).toBeTruthy()

    const [membership] = await db.select().from(memberships).where(eq(memberships.userId, result.ownerId))
    expect(membership?.tenantId).toBe(result.businessId)
    expect(membership?.role).toBe('owner')

    const [owner] = await db.select().from(users).where(eq(users.id, result.ownerId))
    expect(owner).toBeTruthy()
    expect(verifyPassword('correct horse battery staple', owner!.passwordHash)).toBe(true)
    expect(verifyPassword('wrong password', owner!.passwordHash)).toBe(false)
  })

  test('a freshly initialised business lists the same generated tools as any other tenant', async () => {
    const reference = await initialiseBusiness(db, {
      businessName: 'Reference Co',
      timezone: 'America/New_York',
      storeName: 'Reference Store',
      ownerEmail: `ref-${randomUUID()}@example.com`,
      ownerPassword: 'reference-password-123',
    })
    const fresh = await initialiseBusiness(db, {
      businessName: 'Fresh Co',
      timezone: 'America/New_York',
      storeName: 'Fresh Store',
      ownerEmail: `fresh-${randomUUID()}@example.com`,
      ownerPassword: 'fresh-password-123',
    })

    const referenceTools = await generateToolDefinitions((await ctxFor(reference.businessId)).catalog)
    const freshTools = await generateToolDefinitions((await ctxFor(fresh.businessId)).catalog)

    expect(freshTools.map((t) => t.name).sort()).toEqual(referenceTools.map((t) => t.name).sort())
    expect(freshTools.some((t) => t.name === 'create_store')).toBe(true)
  })

  test('a second store can be added, and orders at each store are distinguishable', async () => {
    const { businessId, storeId: firstStoreId } = await initialiseBusiness(db, {
      businessName: 'Two Store Co',
      timezone: 'America/New_York',
      storeName: 'Downtown',
      ownerEmail: `twostore-${randomUUID()}@example.com`,
      ownerPassword: 'two-store-password',
    })
    const ctx = await ctxFor(businessId)

    const createSecondStore = (await executeTool(ctx, 'create_store', {
      name: 'Uptown',
      timezone: 'America/New_York',
      active: true,
    })) as { status: string; rowId: string }
    expect(createSecondStore.status).toBe('approved')
    const secondStoreId = createSecondStore.rowId
    expect(secondStoreId).not.toBe(firstStoreId)

    const channel = (await executeTool(ctx, 'create_channel', { key: 'dine_in', name_zh: '堂食', name_en: 'dine-in' })) as {
      rowId: string
    }
    const channelId = channel.rowId

    await executeTool(ctx, 'create_order', {
      channel_id: channelId,
      ordered_at: new Date().toISOString(),
      store_id: firstStoreId,
    })
    await executeTool(ctx, 'create_order', {
      channel_id: channelId,
      ordered_at: new Date().toISOString(),
      store_id: secondStoreId,
    })

    const storeIds = (await db.select().from(orders).where(eq(orders.tenantId, businessId))).map((o) => o.storeId)
    expect(new Set(storeIds)).toEqual(new Set([firstStoreId, secondStoreId]))
  })

  test('store_id on orders and expenses stays nullable (forward-compatible, rows predating stores)', async () => {
    const { businessId } = await initialiseBusiness(db, {
      businessName: 'No Store Field Co',
      timezone: 'America/New_York',
      storeName: 'Only Store',
      ownerEmail: `nostore-${randomUUID()}@example.com`,
      ownerPassword: 'no-store-password',
    })
    const ctx = await ctxFor(businessId)
    const channel = (await executeTool(ctx, 'create_channel', { key: 'dine_in', name_zh: '堂食', name_en: 'dine-in' })) as {
      rowId: string
    }
    const channelId = channel.rowId

    await executeTool(ctx, 'create_order', { channel_id: channelId, ordered_at: new Date().toISOString() })
    await executeTool(ctx, 'create_expense', { category: 'rent', amount: '100.00', incurred_at: new Date().toISOString() })

    const [order] = await db.select().from(orders).where(eq(orders.tenantId, businessId))
    expect(order?.storeId).toBeNull()
    const [expense] = await db.select().from(expenses).where(eq(expenses.tenantId, businessId))
    expect(expense?.storeId).toBeNull()
  })

  test('a user belonging to two businesses reads neither business through the other', async () => {
    const first = await initialiseBusiness(db, {
      businessName: 'Business A',
      timezone: 'America/New_York',
      storeName: 'A Store',
      ownerEmail: `a-${randomUUID()}@example.com`,
      ownerPassword: 'shared-password-123',
    })
    const second = await initialiseBusiness(db, {
      businessName: 'Business B',
      timezone: 'America/New_York',
      storeName: 'B Store',
      ownerEmail: `b-${randomUUID()}@example.com`,
      ownerPassword: 'shared-password-456',
    })

    // The same person, now also a member of a second business: a second
    // membership row for the same user id, not a second user.
    await db.insert(memberships).values({ tenantId: second.businessId, userId: first.ownerId, role: 'staff' })

    const ctxA = await ctxFor(first.businessId)
    await executeTool(ctxA, 'create_ingredient', { name_zh: '盐', name_en: 'salt', base_unit: 'g' })

    const ctxB = await ctxFor(second.businessId)
    const resultsInB = ((await executeTool(ctxB, 'search_ingredient', {})) as any).rows
    expect(resultsInB).toEqual([])
  })

  test('stores are deactivated, never deleted', async () => {
    const { businessId, storeId } = await initialiseBusiness(db, {
      businessName: 'Deactivate Co',
      timezone: 'America/New_York',
      storeName: 'Will Close',
      ownerEmail: `deactivate-${randomUUID()}@example.com`,
      ownerPassword: 'deactivate-password',
    })
    const ctx = await ctxFor(businessId)

    const updated = (await executeTool(ctx, 'update_store', { id: storeId, active: false })) as { status: string }
    expect(updated.status).toBe('approved')

    const read = await executeTool(ctx, 'read_store', { id: storeId })
    expect((read as { active: boolean }).active).toBe(false)
  })
})

describe('item 3.26 — existing businesses pick up default catalog changes', () => {
  test('a stale field definition from before a type change is corrected, without touching business data', async () => {
    const { businessId } = await initialiseBusiness(db, {
      businessName: 'Stale Catalog Co',
      timezone: 'America/New_York',
      storeName: 'Main',
      ownerEmail: `stale-${randomUUID()}@example.com`,
      ownerPassword: 'stale-password-123',
    })
    const ctx = await ctxFor(businessId)

    // A real ingredient, with real allergen data — must survive untouched.
    const ingredient = (await executeTool(ctx, 'create_ingredient', {
      name_zh: '酱油',
      name_en: 'soy sauce',
      base_unit: 'ml',
      allergens: ['soy', 'wheat'],
    })) as { rowId: string }

    // Simulate a tenant whose catalog row for `ingredient.allergens` was
    // registered before this field's type was corrected to 'array' (the
    // actual 3.22 bug) — only the catalog's *description* is wrong here,
    // never the core-table column itself.
    await db
      .update(catalogFields)
      .set({ type: 'string' })
      .where(and(eq(catalogFields.tenantId, businessId), eq(catalogFields.key, 'allergens')))

    const staleType = (await ctx.catalog.getEntityType('ingredient'))?.fields.find((f) => f.key === 'allergens')?.type
    expect(staleType).toBe('string')

    await syncCatalogDefaults(db, [businessId])

    const fixedType = (await ctx.catalog.getEntityType('ingredient'))?.fields.find((f) => f.key === 'allergens')?.type
    expect(fixedType).toBe('array')

    // The actual data was never touched by the catalog-only fix above.
    const [row] = await db.select().from(ingredients).where(eq(ingredients.id, ingredient.rowId))
    expect(row?.allergens).toEqual(['soy', 'wheat'])
  })

  test('running it twice in a row is a no-op, not a duplicate or an error', async () => {
    const { businessId } = await initialiseBusiness(db, {
      businessName: 'Idempotent Co',
      timezone: 'America/New_York',
      storeName: 'Main',
      ownerEmail: `idempotent-${randomUUID()}@example.com`,
      ownerPassword: 'idempotent-password-123',
    })

    await syncCatalogDefaults(db, [businessId])
    await syncCatalogDefaults(db, [businessId])

    const catalog = new Catalog(db, businessId)
    const entityType = await catalog.getEntityType('ingredient')
    // Still exactly one 'allergens' field on 'ingredient', not two.
    expect(entityType?.fields.filter((f) => f.key === 'allergens').length).toBe(1)
  })

  test("a business's own custom entity type is left alone", async () => {
    const { businessId } = await initialiseBusiness(db, {
      businessName: 'Custom Entity Co',
      timezone: 'America/New_York',
      storeName: 'Main',
      ownerEmail: `custom-${randomUUID()}@example.com`,
      ownerPassword: 'custom-password-123',
    })
    const catalog = new Catalog(db, businessId)

    await catalog.registerEntityType({ key: 'farmers_market_stall', name: { zh: '摊位', en: 'stall' } })
    await catalog.addField({
      entityTypeKey: 'farmers_market_stall',
      key: 'rent',
      type: 'number',
      required: true,
      name: { zh: '租金', en: 'rent' },
    })

    await syncCatalogDefaults(db, [businessId])

    const entityType = await catalog.getEntityType('farmers_market_stall')
    expect(entityType?.fields.find((f) => f.key === 'rent')?.type).toBe('number')
  })
})
