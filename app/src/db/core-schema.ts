import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'

// The eight default entities (plan.md §四 item 1.3) plus recipe_lines, the
// join table a recipe tree is walked through. Money and weight are always
// `numeric` (rule 1). Every table carries tenant_id (rule 7). Each table's
// *shape* lives here as a migration; its *description* is registered in the
// catalog (src/catalog/core-entities.ts) in the same format as everything
// else (rule 3's exception for core tables).
//
// Not yet built: unit conversion and pack-size math (a domain block, item
// 2.x) and recipe versioning / historical cost snapshots (rule 6, relevant
// once cost computation exists in Stage 4). Quotes and recipe quantities
// are stored as entered, not converted.

export const ingredients = pgTable('ingredients', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  nameZh: text('name_zh'),
  nameEn: text('name_en'),
  baseUnit: text('base_unit').notNull(),
  allergens: text('allergens').array().notNull().default(sql`'{}'::text[]`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const suppliers = pgTable('suppliers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// Append-only by convention: a price change is a new row, never an update
// to an existing one (the "current price" is just the newest `preferred`
// quote). Not yet enforced at the DB level.
export const quotes = pgTable(
  'quotes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    ingredientId: uuid('ingredient_id').notNull(),
    supplierId: uuid('supplier_id').notNull(),
    pricePerUnit: numeric('price_per_unit').notNull(),
    unit: text('unit').notNull(),
    preferred: boolean('preferred').notNull().default(false),
    quotedAt: timestamp('quoted_at', { withTimezone: true }).notNull(),
    // Nullable for now: the first core-table column wired to provenance
    // (item 1.4's acceptance case). Extending the same pattern to other
    // business columns is follow-on work.
    //
    // No `.references()` here: provenance lives in provenance-schema.ts,
    // and drizzle-kit's loader can't follow a cross-file import between
    // two files it's loading directly (same class of issue as the
    // schema.ts barrel in drizzle.config.ts). The FK constraint itself is
    // added by hand in the generated migration instead.
    provenanceId: uuid('provenance_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.ingredientId],
      foreignColumns: [ingredients.id],
      name: 'quotes_ingredient_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.supplierId],
      foreignColumns: [suppliers.id],
      name: 'quotes_supplier_id_fkey',
    }).onDelete('cascade'),
  ],
)

export const recipes = pgTable('recipes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  nameZh: text('name_zh'),
  nameEn: text('name_en'),
  yieldQty: numeric('yield_qty').notNull(),
  yieldUnit: text('yield_unit').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// A line references either an ingredient or another recipe (a sub-recipe)
// — never both, never neither. Full cycle detection across the whole tree
// is deferred to the recipe-expansion domain block (item 2.x); this only
// guards the trivial one-hop case (a recipe directly referencing itself).
export const recipeLines = pgTable(
  'recipe_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    recipeId: uuid('recipe_id').notNull(),
    ingredientId: uuid('ingredient_id'),
    subRecipeId: uuid('sub_recipe_id'),
    quantity: numeric('quantity').notNull(),
    unit: text('unit').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.recipeId],
      foreignColumns: [recipes.id],
      name: 'recipe_lines_recipe_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.ingredientId],
      foreignColumns: [ingredients.id],
      name: 'recipe_lines_ingredient_id_fkey',
    }),
    foreignKey({
      columns: [table.subRecipeId],
      foreignColumns: [recipes.id],
      name: 'recipe_lines_sub_recipe_id_fkey',
    }),
    check(
      'recipe_lines_exactly_one_reference',
      sql`(${table.ingredientId} is not null) <> (${table.subRecipeId} is not null)`,
    ),
    check(
      'recipe_lines_no_direct_self_reference',
      sql`${table.subRecipeId} is null or ${table.subRecipeId} <> ${table.recipeId}`,
    ),
  ],
)

export const dishes = pgTable(
  'dishes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    nameZh: text('name_zh'),
    nameEn: text('name_en'),
    recipeId: uuid('recipe_id').notNull(),
    // Menu price — what a customer pays. Distinct from cost (what the
    // ingredients cost), which is deliberately still not a stored column
    // (rule 6, computed in Stage 4). Added for item 1.5, whose acceptance
    // case is a price change on a dish; nullable since not every dish has
    // a price set yet.
    price: numeric('price'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.recipeId],
      foreignColumns: [recipes.id],
      name: 'dishes_recipe_id_fkey',
    }),
  ],
)

export const channels = pgTable(
  'channels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    key: text('key').notNull(),
    nameZh: text('name_zh'),
    nameEn: text('name_en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('channels_tenant_key').on(table.tenantId, table.key)],
)

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    channelId: uuid('channel_id').notNull(),
    // Item 3.6: nullable for now (rows predating stores, and the join-table
    // loader limit that already applies to quotes.provenanceId — stores
    // live in business-schema.ts, a different file — mean no `.references()`
    // here either; the FK is hand-added in the generated migration).
    // Tightening to required is a separate later release, per CLAUDE.md's
    // migration rule.
    storeId: uuid('store_id'),
    orderedAt: timestamp('ordered_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.channelId],
      foreignColumns: [channels.id],
      name: 'orders_channel_id_fkey',
    }),
  ],
)

export const expenses = pgTable('expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  storeId: uuid('store_id'),
  category: text('category').notNull(),
  amount: numeric('amount').notNull(),
  incurredAt: timestamp('incurred_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
