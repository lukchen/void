import type { Catalog } from './service.js'

// Registers the graph-layer entity types for item 1.6's acceptance case:
// 员工 (employee) and 设备 (equipment), named explicitly, plus 备料任务
// (prep task) — the thing equipment and employees actually attach to,
// implied by "link equipment to the prep task that uses it" even though
// not named as its own entity type in the backlog text.
//
// Unlike core-entities.ts and provenance-entities.ts, none of these are
// backed by a migrated table — they're rows in the catalog describing
// vertices a caller creates directly through GraphLayer (src/graph/service.ts),
// with no schema change required to add a new one (rule 3).
export async function registerGraphEntityTypes(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'employee',
    name: { zh: '员工', en: 'employee' },
  })
  await catalog.addField({
    entityTypeKey: 'employee',
    key: 'name',
    type: 'string',
    required: true,
    name: { zh: '姓名', en: 'name' },
  })

  await catalog.registerEntityType({
    key: 'equipment',
    name: { zh: '设备', en: 'equipment' },
  })
  await catalog.addField({
    entityTypeKey: 'equipment',
    key: 'name',
    type: 'string',
    required: true,
    name: { zh: '名称', en: 'name' },
  })

  await catalog.registerEntityType({
    key: 'prep_task',
    name: { zh: '备料任务', en: 'prep task' },
  })
  await catalog.addField({
    entityTypeKey: 'prep_task',
    key: 'name',
    type: 'string',
    required: true,
    name: { zh: '名称', en: 'name' },
  })
  await catalog.addField({
    entityTypeKey: 'prep_task',
    // Matches the property key GraphLayer nodes actually carry
    // (`dish_id`, see tests/graph.test.ts) — there's no column-name
    // mapping layer for graph properties, so the catalog key has to be
    // the literal property name already in use.
    key: 'dish_id',
    type: 'ref',
    refEntityTypeKey: 'dish',
    name: { zh: '所属菜品', en: 'dish' },
  })

  await catalog.addRelation({
    key: 'uses_equipment',
    fromEntityTypeKey: 'prep_task',
    toEntityTypeKey: 'equipment',
    name: { zh: '使用设备', en: 'uses equipment' },
  })
  await catalog.addRelation({
    key: 'performed_by',
    fromEntityTypeKey: 'prep_task',
    toEntityTypeKey: 'employee',
    name: { zh: '由谁执行', en: 'performed by' },
  })
}
