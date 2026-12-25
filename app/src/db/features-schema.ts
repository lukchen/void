import { boolean, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

// A Feature is a catalog-registered (rule 3), tenant-scoped, named
// composition of block instances — toggleable, and edited through the
// same Writer path (src/writer/service.ts) as every core table, so
// changes land in `pending` and are undoable like anything else (rule
// 8/9) rather than through a bespoke versioning scheme.
//
// `block_type` and `block_key` are plain text, not a Postgres enum, for
// the same reason catalog_fields.type is (see db/catalog-schema.ts):
// the set of block types/kinds is Zod data (src/features/calculation.ts),
// not a database constraint, so adding one never needs a migration.
//
// Only one *primary* block instance per Feature for now — the backlog's
// own "composition of block instances" phrasing allows for more, but
// nothing yet needs more than one, and Stage 2's own ordering rationale
// (concrete before general) argues against building a multi-block
// pipeline with no second real example to validate it against. Extend
// when a real Feature needs it, not before.
//
// `dependencies` (item 2.6) is additive, not a second primary block: a
// list of other block instances this Feature's composition references
// (so far only Data-block ones, i.e. a graph-layer entity type) without
// anything here yet actually consuming them in evaluation — v1 only
// requires the dependency to be declared and visible in storage
// (src/features/data-block.ts validates a dependency resolves to a real
// entity type; nothing wires it into `evaluateFeature` yet).
export const features = pgTable(
  'features',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    key: text('key').notNull(),
    nameZh: text('name_zh'),
    nameEn: text('name_en'),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    enabled: boolean('enabled').notNull().default(true),
    blockType: text('block_type').notNull(),
    blockKey: text('block_key').notNull(),
    params: jsonb('params').notNull(),
    dependencies: jsonb('dependencies').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('features_tenant_key').on(table.tenantId, table.key)],
)
