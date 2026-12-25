import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerFeatureEntityType } from '../src/catalog/feature-entities.js'
import { registerGraphEntityTypes } from '../src/catalog/graph-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { DataBlockError, validateDataBlockDependency } from '../src/features/data-block.js'
import { loadFeature } from '../src/features/service.js'
import { Writer } from '../src/writer/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

describe('Data block v1 (item 2.6): the graph layer (1.6) as a usable block type', () => {
  test("a Feature can declare a dependency on a Data block instance backed by an existing graph-layer entity type, visible in its stored composition", async () => {
    const tenantId = randomUUID()
    const catalog = new Catalog(db, tenantId)
    await registerFeatureEntityType(catalog)
    await registerGraphEntityTypes(catalog)
    const writer = new Writer(db, tenantId, catalog)

    const record = await writer.propose({
      entityTypeKey: 'feature',
      operation: 'create',
      patch: {
        key: 'dish_cost',
        enabled: true,
        block_type: 'calculation',
        block_key: 'cost_aggregation',
        params: {},
        dependencies: [{ block_type: 'data', block_key: 'equipment' }],
      },
      proposedBy: 'ai',
    })
    expect(record.status).toBe('approved')

    const stored = await loadFeature(db, tenantId, 'dish_cost')
    expect(stored.dependencies).toEqual([{ block_type: 'data', block_key: 'equipment' }])
  })

  test('a Feature with no declared dependencies defaults to an empty list', async () => {
    const tenantId = randomUUID()
    const catalog = new Catalog(db, tenantId)
    await registerFeatureEntityType(catalog)
    const writer = new Writer(db, tenantId, catalog)

    await writer.propose({
      entityTypeKey: 'feature',
      operation: 'create',
      patch: { key: 'dish_cost', enabled: true, block_type: 'calculation', block_key: 'cost_aggregation', params: {} },
      proposedBy: 'ai',
    })

    const stored = await loadFeature(db, tenantId, 'dish_cost')
    expect(stored.dependencies).toEqual([])
  })

  test('validateDataBlockDependency resolves a real graph-layer entity type (设备/equipment, from 1.6\'s own acceptance case)', async () => {
    const tenantId = randomUUID()
    const catalog = new Catalog(db, tenantId)
    await registerGraphEntityTypes(catalog)

    await expect(validateDataBlockDependency(catalog, 'equipment')).resolves.toBeUndefined()
  })

  test('validateDataBlockDependency rejects a core-table entity type — Data blocks are the graph layer, not core tables', async () => {
    const tenantId = randomUUID()
    const catalog = new Catalog(db, tenantId)
    await registerCoreEntityTypes(catalog)

    await expect(validateDataBlockDependency(catalog, 'ingredient')).rejects.toThrow(DataBlockError)
  })

  test('validateDataBlockDependency rejects an entity type that was never registered', async () => {
    const tenantId = randomUUID()
    const catalog = new Catalog(db, tenantId)

    await expect(validateDataBlockDependency(catalog, 'no_such_entity_type')).rejects.toThrow(DataBlockError)
  })
})
