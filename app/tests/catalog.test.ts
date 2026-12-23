import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

describe('semantic catalog v1', () => {
  test('registers an entity type and fields through the catalog API alone, no migration needed', async () => {
    // A fresh tenant per test run: proves this is an insert, not a migration
    // — nothing here touches the schema, only catalog_* rows.
    const catalog = new Catalog(db, randomUUID())

    await catalog.registerUnit({
      key: 'kg',
      name: { zh: '千克', en: 'kilogram' },
    })

    await catalog.registerEntityType({
      key: 'pickled_radish_batch',
      name: { zh: '酸萝卜批次', en: 'pickled radish batch' },
    })

    await catalog.addField({
      entityTypeKey: 'pickled_radish_batch',
      key: 'pickled_at',
      type: 'date',
      required: true,
      name: { zh: '腌制日期', en: 'pickled at' },
    })

    await catalog.addField({
      entityTypeKey: 'pickled_radish_batch',
      key: 'weight_kg',
      type: 'number',
      unitKey: 'kg',
      required: true,
      name: { zh: '重量', en: 'weight' },
    })

    await catalog.addField({
      entityTypeKey: 'pickled_radish_batch',
      key: 'recipe',
      type: 'ref',
      refEntityTypeKey: 'recipe',
      required: false,
      name: { zh: '配方', en: 'recipe' },
    })

    const entityType = await catalog.getEntityType('pickled_radish_batch')

    expect(entityType?.name).toEqual({ zh: '酸萝卜批次', en: 'pickled radish batch' })

    const byKey = Object.fromEntries(entityType?.fields.map((f) => [f.key, f]) ?? [])

    expect(byKey.pickled_at?.name).toEqual({ zh: '腌制日期', en: 'pickled at' })
    expect(byKey.pickled_at?.type).toBe('date')

    expect(byKey.weight_kg?.name).toEqual({ zh: '重量', en: 'weight' })
    expect(byKey.weight_kg?.unitKey).toBe('kg')

    expect(byKey.recipe?.name).toEqual({ zh: '配方', en: 'recipe' })
    expect(byKey.recipe?.refEntityTypeKey).toBe('recipe')
    // "recipe" the entity type doesn't exist yet (it lands in item 1.3) —
    // a ref field can still point forward to it.
  })

  test('two tenants can register the same entity type key without colliding', async () => {
    const catalogA = new Catalog(db, randomUUID())
    const catalogB = new Catalog(db, randomUUID())

    await catalogA.registerEntityType({
      key: 'dish',
      name: { zh: '菜品', en: 'dish' },
    })
    await catalogB.registerEntityType({
      key: 'dish',
      name: { zh: '菜品', en: 'dish' },
    })

    expect(await catalogA.getEntityType('dish')).not.toBeNull()
    expect(await catalogB.getEntityType('dish')).not.toBeNull()
  })

  test('registers a relation between two entity types', async () => {
    const catalog = new Catalog(db, randomUUID())

    await catalog.registerEntityType({ key: 'dish', name: { zh: '菜品', en: 'dish' } })
    await catalog.registerEntityType({ key: 'recipe', name: { zh: '配方', en: 'recipe' } })

    const relation = await catalog.addRelation({
      key: 'uses_recipe',
      fromEntityTypeKey: 'dish',
      toEntityTypeKey: 'recipe',
      name: { zh: '使用配方', en: 'uses recipe' },
    })

    expect(relation.key).toBe('uses_recipe')
  })

  test('a relation referencing an unregistered entity type fails clearly', async () => {
    const catalog = new Catalog(db, randomUUID())
    await catalog.registerEntityType({ key: 'dish', name: { zh: '菜品', en: 'dish' } })

    await expect(
      catalog.addRelation({
        key: 'uses_recipe',
        fromEntityTypeKey: 'dish',
        toEntityTypeKey: 'recipe',
        name: { zh: '使用配方', en: 'uses recipe' },
      }),
    ).rejects.toThrow('catalog entity type "recipe" not found')
  })

  test('adding a field to an unregistered entity type fails clearly', async () => {
    const catalog = new Catalog(db, randomUUID())

    await expect(
      catalog.addField({
        entityTypeKey: 'does_not_exist',
        key: 'x',
        type: 'string',
        required: false,
        name: { zh: 'x', en: 'x' },
      }),
    ).rejects.toThrow('catalog entity type "does_not_exist" not found')
  })
})
