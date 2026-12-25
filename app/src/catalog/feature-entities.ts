import type { Catalog } from './service.js'

// Registers the 'feature' entity type (item 2.5) — unlike the graph-layer
// entity types (graph-entities.ts), this one is backed by a real migrated
// table (src/db/features-schema.ts) and routed through the Writer
// (src/writer/registry.ts), so creating or editing a Feature goes through
// the same pending/risk-tier/undo path as every core table (rule 8/9),
// not a bespoke mechanism.
//
// `params` is the first field anywhere in the catalog typed 'json' — a
// Feature's block instance needs structured parameters (which recipe,
// which quantity), and serializing that into a 'string' field would hide
// the very structure rule 5 wants readable back out of the catalog.
export async function registerFeatureEntityType(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'feature',
    name: { zh: '功能', en: 'feature' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'key',
    type: 'string',
    required: true,
    name: { zh: '标识', en: 'key' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'description_zh',
    type: 'string',
    name: { zh: '中文说明', en: 'Chinese description' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'description_en',
    type: 'string',
    name: { zh: '英文说明', en: 'English description' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'enabled',
    type: 'boolean',
    required: true,
    name: { zh: '是否启用', en: 'enabled' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'block_type',
    type: 'string',
    required: true,
    name: { zh: '积木类型', en: 'block type' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'block_key',
    type: 'string',
    required: true,
    name: { zh: '积木种类', en: 'block kind' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    key: 'params',
    type: 'json',
    required: true,
    name: { zh: '参数', en: 'parameters' },
  })
  await catalog.addField({
    entityTypeKey: 'feature',
    // Item 2.6: other block instances this Feature's composition
    // references (so far, Data-block ones — see src/features/data-block.ts)
    // besides its one primary block above. An array, e.g.
    // [{ block_type: 'data', block_key: 'equipment' }].
    key: 'dependencies',
    type: 'json',
    name: { zh: '依赖', en: 'dependencies' },
  })
}
