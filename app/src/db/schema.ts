import {
  boolean,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'

// The semantic catalog: the AI reads this before it reads any core table.
// Registering a new unit, entity type, field or relation is a row insert
// here, never a migration (rule 3) — that's the whole point of this layer.
// Core tables (item 1.3) get their shape from a migration, same as these
// catalog tables do, but their *description* is just more rows here too.

export const catalogUnits = pgTable(
  'catalog_units',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    key: text('key').notNull(),
    nameZh: text('name_zh').notNull(),
    nameEn: text('name_en').notNull(),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('catalog_units_tenant_key').on(table.tenantId, table.key)],
)

export const catalogEntityTypes = pgTable(
  'catalog_entity_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    key: text('key').notNull(),
    nameZh: text('name_zh').notNull(),
    nameEn: text('name_en').notNull(),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('catalog_entity_types_tenant_key').on(table.tenantId, table.key)],
)

// Field type is intentionally a plain text column, not a Postgres enum:
// the set of field types is part of the Zod schema (rule 2), not the
// database schema, so adding one never needs a migration either.
export const catalogFields = pgTable(
  'catalog_fields',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    entityTypeId: uuid('entity_type_id').notNull(),
    key: text('key').notNull(),
    type: text('type').notNull(),
    unitId: uuid('unit_id'),
    // Soft reference for type 'ref' fields: the key of the entity type this
    // field points to. Not a foreign key — the target may be registered
    // later (forward references are normal for catalog data).
    refEntityTypeKey: text('ref_entity_type_key'),
    required: boolean('required').notNull().default(false),
    nameZh: text('name_zh').notNull(),
    nameEn: text('name_en').notNull(),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('catalog_fields_tenant_entity_key').on(table.tenantId, table.entityTypeId, table.key),
    foreignKey({
      columns: [table.entityTypeId],
      foreignColumns: [catalogEntityTypes.id],
      name: 'catalog_fields_entity_type_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.unitId],
      foreignColumns: [catalogUnits.id],
      name: 'catalog_fields_unit_id_fkey',
    }),
  ],
)

export const catalogRelations = pgTable(
  'catalog_relations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    key: text('key').notNull(),
    fromEntityTypeId: uuid('from_entity_type_id').notNull(),
    toEntityTypeId: uuid('to_entity_type_id').notNull(),
    nameZh: text('name_zh').notNull(),
    nameEn: text('name_en').notNull(),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('catalog_relations_tenant_key').on(table.tenantId, table.key),
    foreignKey({
      columns: [table.fromEntityTypeId],
      foreignColumns: [catalogEntityTypes.id],
      name: 'catalog_relations_from_entity_type_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.toEntityTypeId],
      foreignColumns: [catalogEntityTypes.id],
      name: 'catalog_relations_to_entity_type_id_fkey',
    }).onDelete('cascade'),
  ],
)
