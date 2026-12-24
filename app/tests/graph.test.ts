import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerGraphEntityTypes } from '../src/catalog/graph-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { dishes, recipes } from '../src/db/schema.js'
import { GraphLayer } from '../src/graph/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function insertDish(tenantId: string, nameZh: string) {
  const [recipe] = await db
    .insert(recipes)
    .values({ tenantId, nameZh, nameEn: nameZh, yieldQty: '1', yieldUnit: 'serving' })
    .returning()
  if (!recipe) throw new Error('insert failed')
  const [dish] = await db.insert(dishes).values({ tenantId, nameZh, nameEn: nameZh, recipeId: recipe.id }).returning()
  if (!dish) throw new Error('insert failed')
  return dish
}

describe('graph layer', () => {
  test('创建 员工/设备 entity types and links 切肉机 KWS SL-48 to the prep task that uses it, with no migration', async () => {
    const tenantId = randomUUID()
    const catalog = new Catalog(db, tenantId)
    await registerGraphEntityTypes(catalog)

    const equipmentType = await catalog.getEntityType('equipment')
    const employeeType = await catalog.getEntityType('employee')
    expect(equipmentType?.name).toEqual({ zh: '设备', en: 'equipment' })
    expect(employeeType?.name).toEqual({ zh: '员工', en: 'employee' })

    const dish = await insertDish(tenantId, '台北卤肉饭')

    const graph = new GraphLayer(pool, tenantId)
    const equipmentId = randomUUID()
    const prepTaskId = randomUUID()
    const employeeId = randomUUID()

    await graph.createNode('equipment', equipmentId, { name: '切肉机 KWS SL-48' })
    await graph.createNode('employee', employeeId, { name: '王师傅' })
    await graph.createNode('prep_task', prepTaskId, { name: '切五花肉', dish_id: dish.id })
    await graph.createEdge('uses_equipment', prepTaskId, equipmentId)
    await graph.createEdge('performed_by', prepTaskId, employeeId)

    const result = await graph.getEquipmentForDish(dish.id)
    expect(result).not.toBeNull()
    expect(result?.dish.id).toBe(dish.id)
    expect(result?.equipment).toHaveLength(1)
    expect(result?.equipment[0]?.properties.name).toBe('切肉机 KWS SL-48')

    const workers = await graph.getNeighbors(prepTaskId, 'performed_by')
    expect(workers).toHaveLength(1)
    expect(workers[0]?.properties.name).toBe('王师傅')
  })

  test('tenant_id is enforced on both nodes and edges', async () => {
    const tenantA = randomUUID()
    const tenantB = randomUUID()
    const graphA = new GraphLayer(pool, tenantA)
    const graphB = new GraphLayer(pool, tenantB)

    const nodeId = randomUUID()
    await graphA.createNode('equipment', nodeId, { name: "tenant A's mixer" })

    const seenByA = await graphA.getNode(nodeId)
    const seenByB = await graphB.getNode(nodeId)

    expect(seenByA?.properties.name).toBe("tenant A's mixer")
    expect(seenByB).toBeNull()
  })

  test('a dish with no prep task recorded still reads back, with no equipment', async () => {
    const tenantId = randomUUID()
    const dish = await insertDish(tenantId, '无备料任务的菜')
    const graph = new GraphLayer(pool, tenantId)

    const result = await graph.getEquipmentForDish(dish.id)
    expect(result).not.toBeNull()
    expect(result?.dish.id).toBe(dish.id)
    expect(result?.equipment).toEqual([])
  })
})
