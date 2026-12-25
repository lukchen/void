import type { Catalog } from './service.js'

// Registers the 'view' entity type (item 2.7) — same pattern as 'feature'
// (2.5, catalog/feature-entities.ts): backed by a real migrated table
// (src/db/views-schema.ts) and routed through the Writer
// (src/writer/registry.ts), so creating or editing a View goes through
// the same pending/risk-tier/undo path as every core table (rule 8/9).
export async function registerViewEntityType(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'view',
    name: { zh: '视图', en: 'view' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    key: 'key',
    type: 'string',
    required: true,
    name: { zh: '标识', en: 'key' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    key: 'description_zh',
    type: 'string',
    name: { zh: '中文说明', en: 'Chinese description' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    key: 'description_en',
    type: 'string',
    name: { zh: '英文说明', en: 'English description' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    key: 'entity_type_key',
    type: 'string',
    required: true,
    name: { zh: '来源实体类型', en: 'source entity type' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    // Array of catalog field keys of entity_type_key to include per row,
    // e.g. ["name_zh", "name_en", "price"].
    key: 'fields',
    type: 'json',
    required: true,
    name: { zh: '字段', en: 'fields' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    // Calculation block instances (2.5) attached per row — see
    // src/views/service.ts for the exact shape.
    key: 'calculations',
    type: 'json',
    name: { zh: '计算', en: 'calculations' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    // Exact-match field=value conditions, e.g. { "price": "12.00" }.
    key: 'filter',
    type: 'json',
    name: { zh: '筛选', en: 'filter' },
  })
  await catalog.addField({
    entityTypeKey: 'view',
    // { field, direction } or absent for unsorted.
    key: 'sort',
    type: 'json',
    name: { zh: '排序', en: 'sort' },
  })
}
