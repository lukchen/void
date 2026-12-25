import type { Catalog } from './service.js'

// Registers the 'output' entity type (item 2.9) — same pattern as
// 'feature' (2.5), 'view' (2.7) and 'trigger' (2.8): backed by a real
// migrated table (src/db/outputs-schema.ts) and routed through the Writer
// (src/writer/registry.ts), so creating or editing an Output goes through
// the same pending/risk-tier/undo path as every core table (rule 8/9).
export async function registerOutputEntityType(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'output',
    name: { zh: '输出', en: 'output' },
  })
  await catalog.addField({
    entityTypeKey: 'output',
    key: 'key',
    type: 'string',
    required: true,
    name: { zh: '标识', en: 'key' },
  })
  await catalog.addField({
    entityTypeKey: 'output',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'output',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'output',
    key: 'description_zh',
    type: 'string',
    name: { zh: '中文说明', en: 'Chinese description' },
  })
  await catalog.addField({
    entityTypeKey: 'output',
    key: 'description_en',
    type: 'string',
    name: { zh: '英文说明', en: 'English description' },
  })
  await catalog.addField({
    entityTypeKey: 'output',
    // e.g. "采购单：{{name_zh}} {{quantity}} {{unit}}，成本 ¥{{cost}}".
    key: 'template',
    type: 'string',
    required: true,
    name: { zh: '模板', en: 'template' },
  })
  await catalog.addField({
    entityTypeKey: 'output',
    // Calculation block instances whose results become placeholders — see
    // src/outputs/service.ts for the exact shape.
    key: 'calculations',
    type: 'json',
    name: { zh: '计算', en: 'calculations' },
  })
}
