import type { Catalog } from './service.js'

// Registers the 'trigger' entity type (item 2.8) — same pattern as
// 'feature' (2.5) and 'view' (2.7): backed by a real migrated table
// (src/db/triggers-schema.ts) and routed through the Writer
// (src/writer/registry.ts), so creating or editing a Trigger goes through
// the same pending/risk-tier/undo path as every core table (rule 8/9).
//
// `last_evaluated_true` and `last_fired_at` are deliberately NOT
// registered here — they're bookkeeping the check mechanism
// (src/triggers/service.ts) keeps for itself, not business data a human
// or the AI sets directly, the same way `created_at` isn't registered for
// 'feature'/'view' either.
export async function registerTriggerEntityType(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'trigger',
    name: { zh: '触发器', en: 'trigger' },
  })
  await catalog.addField({
    entityTypeKey: 'trigger',
    key: 'key',
    type: 'string',
    required: true,
    name: { zh: '标识', en: 'key' },
  })
  await catalog.addField({
    entityTypeKey: 'trigger',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'trigger',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'trigger',
    key: 'description_zh',
    type: 'string',
    name: { zh: '中文说明', en: 'Chinese description' },
  })
  await catalog.addField({
    entityTypeKey: 'trigger',
    key: 'description_en',
    type: 'string',
    name: { zh: '英文说明', en: 'English description' },
  })
  await catalog.addField({
    entityTypeKey: 'trigger',
    // 'schedule' | 'condition'.
    key: 'kind',
    type: 'string',
    required: true,
    name: { zh: '类型', en: 'kind' },
  })
  await catalog.addField({
    entityTypeKey: 'trigger',
    // A cron expression — for 'schedule' kind, when this fires; for
    // 'condition' kind, how often the condition gets checked.
    key: 'schedule',
    type: 'string',
    required: true,
    name: { zh: '调度表达式', en: 'schedule (cron)' },
  })
  await catalog.addField({
    entityTypeKey: 'trigger',
    // Required for 'condition' kind, absent for 'schedule' kind — see
    // src/triggers/service.ts for the exact shape.
    key: 'condition',
    type: 'json',
    name: { zh: '条件', en: 'condition' },
  })
}
