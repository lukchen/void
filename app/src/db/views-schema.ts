import { jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

// A View (item 2.7) is catalog-registered data, same pattern as Feature
// (2.5): which fields/calculations, from which entity type, with what
// filter/sort — never a hand-written query. `entity_type_key` is scoped
// to core tables for v1 (resolved the same way the Writer resolves one,
// src/writer/registry.ts's `resolveTable`) — not the graph layer (1.6),
// since nothing yet needs a View over a Data-block (2.6) entity type and
// building that support speculatively would be the "over-abstracted
// blocks" plan.md warns about. Extend once a real View needs it.
export const views = pgTable(
  'views',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    key: text('key').notNull(),
    nameZh: text('name_zh'),
    nameEn: text('name_en'),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    entityTypeKey: text('entity_type_key').notNull(),
    // Catalog field keys (snake_case) of the source entity type to
    // include in each result row.
    fields: jsonb('fields').notNull(),
    // Calculation block instances (2.5) attached per row — see
    // src/views/service.ts for the exact shape each entry must have.
    calculations: jsonb('calculations').notNull().default([]),
    // Exact-match field=value conditions, e.g. { "price": "12.00" } —
    // not a general WHERE-clause DSL (no AND/OR/ranges/operators): v1
    // only needs equality, so that's all that's built.
    filter: jsonb('filter').notNull().default({}),
    // { field, direction } or null for unsorted — one field only.
    sort: jsonb('sort'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('views_tenant_key').on(table.tenantId, table.key)],
)
