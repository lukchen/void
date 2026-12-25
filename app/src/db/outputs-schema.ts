import { jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

// An Output is a stored template (item 2.9) that renders fields and
// Calculation-block (2.5) outputs into text — e.g. a purchase-order line,
// a daily summary line. Stops at generation: no channel/person/platform
// delivery here (Stage 6, rule 12).
export const outputs = pgTable(
  'outputs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    key: text('key').notNull(),
    nameZh: text('name_zh'),
    nameEn: text('name_en'),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    // e.g. "采购单：{{name_zh}} {{quantity}} {{unit}}，成本 ¥{{cost}}" — see
    // src/outputs/service.ts's `substitute` for the exact placeholder rule.
    template: text('template').notNull(),
    // Calculation block instances whose results become placeholders —
    // [{ block_key, output_key, result_field }]. No row_field/row_param
    // like the View block's (2.7) calculation specs: an Output has no
    // "row" to read one from — every param a calculation needs comes from
    // the caller's own values at render time (src/outputs/service.ts).
    calculations: jsonb('calculations').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('outputs_tenant_key').on(table.tenantId, table.key)],
)
