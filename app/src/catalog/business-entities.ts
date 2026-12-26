import type { Catalog } from './service.js'

// Item 3.6: `store` is the one table from business-schema.ts registered in
// the catalog and routed through the Writer like a core table (rule 3's
// exception) — `business`, `user` and `membership` deliberately are not
// (see writer/registry.ts's comment).
export async function registerStoreEntityType(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'store',
    name: { zh: '门店', en: 'store' },
  })
  await catalog.addField({
    entityTypeKey: 'store',
    key: 'name',
    type: 'string',
    required: true,
    name: { zh: '名称', en: 'name' },
  })
  await catalog.addField({
    entityTypeKey: 'store',
    key: 'address',
    type: 'string',
    name: { zh: '地址', en: 'address' },
  })
  await catalog.addField({
    entityTypeKey: 'store',
    key: 'timezone',
    type: 'string',
    required: true,
    name: { zh: '时区', en: 'timezone' },
  })
  await catalog.addField({
    entityTypeKey: 'store',
    key: 'active',
    type: 'boolean',
    required: true,
    name: { zh: '启用中', en: 'active' },
  })
  // Item 3.8: every core table gets this field.
  await catalog.addField({
    entityTypeKey: 'store',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })
}
