import type { Catalog } from './service.js'

// Mirrors core-entities.ts: columns from provenance-schema.ts, minus
// id/tenant_id/created_at, registered field-for-field so the AI sees raw
// files and provenance the same uniform way it sees any other table.
export async function registerProvenanceEntityTypes(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'raw_file',
    name: { zh: '原始文件', en: 'raw file' },
  })
  await catalog.addField({
    entityTypeKey: 'raw_file',
    key: 'kind',
    type: 'string',
    required: true,
    name: { zh: '类型', en: 'kind' },
  })
  await catalog.addField({
    entityTypeKey: 'raw_file',
    key: 'original_name',
    type: 'string',
    required: true,
    name: { zh: '原始文件名', en: 'original name' },
  })
  await catalog.addField({
    entityTypeKey: 'raw_file',
    key: 'mime_type',
    type: 'string',
    required: true,
    name: { zh: '文件类型', en: 'mime type' },
  })
  await catalog.addField({
    entityTypeKey: 'raw_file',
    key: 'supersedes_id',
    type: 'ref',
    refEntityTypeKey: 'raw_file',
    name: { zh: '取代的文件', en: 'supersedes' },
  })
  await catalog.addField({
    entityTypeKey: 'raw_file',
    key: 'received_at',
    type: 'date',
    required: true,
    name: { zh: '接收时间', en: 'received at' },
  })

  await catalog.registerEntityType({
    key: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })
  await catalog.addField({
    entityTypeKey: 'provenance',
    key: 'source',
    type: 'string',
    required: true,
    name: { zh: '来源类型', en: 'source' },
  })
  await catalog.addField({
    entityTypeKey: 'provenance',
    key: 'raw_file_id',
    type: 'ref',
    refEntityTypeKey: 'raw_file',
    name: { zh: '原始文件', en: 'raw file' },
  })
  await catalog.addField({
    entityTypeKey: 'provenance',
    key: 'locator',
    type: 'string',
    name: { zh: '定位', en: 'locator' },
  })
  await catalog.addField({
    entityTypeKey: 'provenance',
    key: 'entered_by',
    type: 'string',
    name: { zh: '录入人', en: 'entered by' },
  })
  await catalog.addField({
    entityTypeKey: 'provenance',
    key: 'entered_at',
    type: 'date',
    required: true,
    name: { zh: '录入时间', en: 'entered at' },
  })
}
