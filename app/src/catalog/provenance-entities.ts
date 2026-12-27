import type { Catalog } from './service.js'

// Mirrors core-entities.ts: columns from provenance-schema.ts, minus
// id/tenant_id/created_at, registered field-for-field so the AI sees raw
// files and provenance the same uniform way it sees any other table.
// `createRiskTier` is left at its 'auto' default for both (item 3.1) —
// rule 8 needs a human to confirm what gets *written to core tables*,
// not that evidence was stored. Both route through the Writer (item 3.1,
// writer/registry.ts) but can never be updated (writer/service.ts's
// IMMUTABLE_ENTITY_TYPES) — only ever a new row.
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
    // Travels as a base64 string over the JSON tool interface, decoded to
    // real bytes before it reaches the Writer (src/tools/execute.ts).
    key: 'content',
    type: 'binary',
    name: { zh: '内容', en: 'content' },
    description: { zh: '文件本身；如果是在线文档，留空并填写链接', en: 'the file itself; leave empty for an online document and give its url' },
  })
  await catalog.addField({
    entityTypeKey: 'raw_file',
    key: 'url',
    type: 'string',
    name: { zh: '链接', en: 'url' },
    description: { zh: '在线文档的地址（例如 Google Drive）', en: 'address of an online document (e.g. Google Drive); use mime_type "text/uri-list" and the title as original_name' },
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
  await catalog.addField({
    entityTypeKey: 'raw_file',
    // Item 3.16: sha256 of `content`, hex — only the Import page's own
    // upload path sets this (see provenance-schema.ts's own comment), so
    // it's not `required`.
    key: 'content_hash',
    type: 'string',
    name: { zh: '内容哈希', en: 'content hash' },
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
