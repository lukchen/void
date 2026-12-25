import { sql } from 'drizzle-orm'
import { boolean, check, foreignKey, numeric, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

// The semantic catalog: the AI reads this before it reads any core table.
// Registering a new unit, entity type, field or relation is a row insert
// here, never a migration (rule 3) — that's the whole point of this layer.
// Core tables (core-schema.ts) get their shape from a migration, same as
// these catalog tables do, but their *description* is just more rows here.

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
    // Rule 8's risk tiers, as catalog data: whether *creating* a row of
    // this entity type auto-approves or waits in pending. 'auto' or
    // 'confirm' are the only two structural values — unlike field types
    // (rule 3), this isn't something a user extends, so it's a CHECK, not
    // free text.
    createRiskTier: text('create_risk_tier').notNull().default('auto'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('catalog_entity_types_tenant_key').on(table.tenantId, table.key),
    check('catalog_entity_types_create_risk_tier_valid', sql`${table.createRiskTier} IN ('auto', 'confirm')`),
  ],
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
    // Same risk-tier concept as catalog_entity_types.create_risk_tier,
    // but for *updating* this one field (rule 8's "changing a price,
    // changing allergens... always requires explicit human confirmation").
    // A write touching several fields waits if any one of them is
    // 'confirm' — see src/writer/service.ts.
    riskTier: text('risk_tier').notNull().default('auto'),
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
    check('catalog_fields_risk_tier_valid', sql`${table.riskTier} IN ('auto', 'confirm')`),
  ],
)

// Conversion factors for the unit-conversion domain block
// (src/blocks/unit-conversion.ts) — catalog data (rule 3), so registering a
// new unit pair, density or pack size is an insert, not a migration.
// `ingredientId` null = a universal conversion (e.g. lb -> g); non-null =
// one that only holds for that ingredient (a density-based ml <-> g
// conversion, or a pack size like "case -> can") and is never assumed to
// hold for any other ingredient.
//
// No `.references()` on `ingredientId`: `ingredients` lives in
// core-schema.ts, and drizzle-kit's loader can't follow a cross-file
// import between two files it's loading directly (same issue as
// quotes.provenance_id in core-schema.ts). The FK is hand-added in the
// generated migration instead.
export const catalogUnitConversions = pgTable(
  'catalog_unit_conversions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    fromUnit: text('from_unit').notNull(),
    toUnit: text('to_unit').notNull(),
    // How many `toUnit` equal one `fromUnit`. Exact rule-1 decimal — see
    // src/blocks/unit-conversion.ts, which never parses this as a float.
    factor: numeric('factor').notNull(),
    ingredientId: uuid('ingredient_id'),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Covers two ingredient-specific rows for the same pair (Postgres
    // treats distinct non-null ingredient_id values, or the same one
    // twice, as expected under a plain UNIQUE). It does NOT cover two
    // *global* rows for the same pair, since standard SQL unique
    // constraints treat every NULL as distinct from every other NULL —
    // the partial index below closes that gap.
    unique('catalog_unit_conversions_tenant_pair').on(
      table.tenantId,
      table.fromUnit,
      table.toUnit,
      table.ingredientId,
    ),
    uniqueIndex('catalog_unit_conversions_tenant_pair_global')
      .on(table.tenantId, table.fromUnit, table.toUnit)
      .where(sql`${table.ingredientId} is null`),
    check('catalog_unit_conversions_factor_positive', sql`${table.factor} > 0`),
    check('catalog_unit_conversions_distinct_units', sql`${table.fromUnit} <> ${table.toUnit}`),
  ],
)

// Per-ingredient yield (trim loss) ratio for the yield-loss domain block
// (src/blocks/yield-loss.ts) — usable weight out / raw weight in, e.g.
// 0.9 after peeling. Catalog data (rule 3): registering one is an insert,
// no migration. Unlike catalog_unit_conversions, there's no "global"
// variant here — trim loss is inherently a property of one ingredient,
// never a universal conversion.
//
// No `.references()` on `ingredientId`: same cross-file-import dodge as
// catalog_unit_conversions.ingredient_id above.
export const catalogYieldRatios = pgTable(
  'catalog_yield_ratios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    ingredientId: uuid('ingredient_id').notNull(),
    ratio: numeric('ratio').notNull(),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('catalog_yield_ratios_tenant_ingredient').on(table.tenantId, table.ingredientId),
    check('catalog_yield_ratios_ratio_valid', sql`${table.ratio} > 0 AND ${table.ratio} <= 1`),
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
