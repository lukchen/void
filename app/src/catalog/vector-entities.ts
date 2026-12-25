import type { Catalog } from './service.js'

// Registers the 'entity_alias' entity type (item 1.7) — the one piece of
// the vector-index layer the AI/a human actually writes to and can undo.
// `entity_embeddings` (src/db/vector-schema.ts) stays out of the catalog
// entirely, same reasoning as trigger_firings (2.8): it's bookkeeping the
// mechanism keeps for itself, not something a human edits directly.
export async function registerEntityAliasEntityType(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'entity_alias',
    name: { zh: '实体别名', en: 'entity alias' },
    // Merging two identities always waits for confirmation, regardless of
    // how confident the match was — see src/vector/service.ts for why
    // resolution itself never auto-merges.
    createRiskTier: 'confirm',
  })
  await catalog.addField({
    entityTypeKey: 'entity_alias',
    key: 'entity_type_key',
    type: 'string',
    required: true,
    name: { zh: '实体类型', en: 'entity type' },
  })
  await catalog.addField({
    entityTypeKey: 'entity_alias',
    // Not a catalog `ref` field: the row this alias points at can be any
    // entity type (ingredient, supplier, ...), and `ref` fields assume one
    // fixed target type.
    key: 'entity_id',
    type: 'string',
    required: true,
    name: { zh: '实体 ID', en: 'entity id' },
  })
  await catalog.addField({
    entityTypeKey: 'entity_alias',
    key: 'alias_text',
    type: 'string',
    required: true,
    name: { zh: '别名', en: 'alias text' },
  })
  await catalog.addField({
    entityTypeKey: 'entity_alias',
    key: 'details',
    type: 'json',
    name: { zh: '匹配详情', en: 'match details' },
  })
}
