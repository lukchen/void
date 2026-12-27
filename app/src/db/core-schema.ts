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

// Item 3.8: `provenanceId` below on every core table follows the exact
// pattern `quotes.provenanceId` set in item 1.4 — nullable for now, no
// `.references()` (provenance lives in provenance-schema.ts, a different
// file drizzle-kit's loader can't follow cross-file imports between), FK
// hand-added in the generated migration instead.

// Item 3.35: the tenant's own grouping (food, packaging, cleaning...).
// Nothing is preset (rule 11).
export const ingredientCategories = pgTable('ingredient_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  nameZh: text('name_zh'),
  nameEn: text('name_en'),
  provenanceId: uuid('provenance_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const ingredients = pgTable('ingredients', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  nameZh: text('name_zh'),
  nameEn: text('name_en'),
  baseUnit: text('base_unit').notNull(),
  categoryId: uuid('category_id').references(() => ingredientCategories.id),
  allergens: text('allergens').array().notNull().default(sql`'{}'::text[]`),
  // Tap water and the like: costs 0 without a quote, and never counts as
  // missing one (item 3.34).
  costsNothing: boolean('costs_nothing').notNull().default(false),
  provenanceId: uuid('provenance_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const suppliers = pgTable('suppliers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  provenanceId: uuid('provenance_id'),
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
    // Item 3.35: what exactly was quoted. With both pack fields set,
    // `price_per_unit` is calculated from them (blocks/pack-price.ts).
    brand: text('brand'),
    specification: text('specification'),
    itemNumber: text('item_number'),
    packQuantity: numeric('pack_quantity'),
    packPrice: numeric('pack_price'),
    // In the supplier's own words: "2 cases", "$250 per delivery".
    minimumOrder: text('minimum_order'),
    isEstimate: boolean('is_estimate').notNull().default(false),
    note: text('note'),
    // Null when the source gives no date.
    quotedAt: timestamp('quoted_at', { withTimezone: true }),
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
    check('quotes_pack_quantity_positive', sql`${table.packQuantity} > 0`),
    check('quotes_pack_price_has_quantity', sql`${table.packPrice} is null or ${table.packQuantity} is not null`),
  ],
)

export const recipes = pgTable('recipes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  nameZh: text('name_zh'),
  nameEn: text('name_en'),
  yieldQty: numeric('yield_qty').notNull(),
  yieldUnit: text('yield_unit').notNull(),
  provenanceId: uuid('provenance_id'),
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
    // Null: the recipe says "适量" or "to taste" — `quantity_note` keeps its
    // words, and every cost using this line is incomplete (item 3.34).
    quantity: numeric('quantity'),
    unit: text('unit'),
    quantityNote: text('quantity_note'),
    provenanceId: uuid('provenance_id'),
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
    check('recipe_lines_quantity_or_note', sql`${table.quantity} is not null or ${table.quantityNote} is not null`),
    check('recipe_lines_quantity_has_unit', sql`${table.quantity} is null or ${table.unit} is not null`),
  ],
)

// Item 3.36: the tenant's own menu sections, like ingredientCategories.
export const menuCategories = pgTable('menu_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  nameZh: text('name_zh'),
  nameEn: text('name_en'),
  provenanceId: uuid('provenance_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const dishes = pgTable(
  'dishes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    nameZh: text('name_zh'),
    nameEn: text('name_en'),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    menuCategoryId: uuid('menu_category_id').references(() => menuCategories.id),
    // Not on sale for now. Kept, since old orders refer to it.
    paused: boolean('paused').notNull().default(false),
    // What someone says the dish contains; empty is "nothing stated". What
    // its ingredients say is never stored (blocks/allergens.ts).
    statedAllergens: text('stated_allergens').array().notNull().default(sql`'{}'::text[]`),
    // A dish is made from a recipe, or is an ingredient sold as bought (a
    // canned drink), or neither is entered yet (item 3.36).
    recipeId: uuid('recipe_id'),
    ingredientId: uuid('ingredient_id').references(() => ingredients.id),
    // Item 3.29: how much of the recipe (or ingredient) one sale uses — a pot of 15 tea
    // eggs sold one at a time is 1, not 15. A null unit means the recipe's
    // own yield unit, or the ingredient's base unit. Read only through blocks/dish-cost.ts.
    recipeQuantity: numeric('recipe_quantity').notNull().default('1'),
    recipeUnit: text('recipe_unit'),
    // Menu price — what a customer pays. Distinct from cost (what the
    // ingredients cost), which is deliberately still not a stored column
    // (rule 6, computed in Stage 4). Added for item 1.5, whose acceptance
    // case is a price change on a dish; nullable since not every dish has
    // a price set yet.
    price: numeric('price'),
    provenanceId: uuid('provenance_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.recipeId],
      foreignColumns: [recipes.id],
      name: 'dishes_recipe_id_fkey',
    }),
    check('dishes_recipe_quantity_positive', sql`${table.recipeQuantity} > 0`),
    check('dishes_recipe_or_ingredient', sql`${table.recipeId} is null or ${table.ingredientId} is null`),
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
    provenanceId: uuid('provenance_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('channels_tenant_key').on(table.tenantId, table.key)],
)

// Item 3.7: dish + channel (+ optional store) + an effective date, so a
// dish can price differently on pickup vs. Uber Eats, and differently at
// one store than another. Append-only by convention, the same as
// `quotes` (core-schema.ts's own comment on that table): the "current"
// price for a lookup is the newest matching row, not something a DB
// constraint enforces — see blocks/pricing.ts's resolveDishPrice, the one
// place that convention is actually applied.
export const dishPrices = pgTable(
  'dish_prices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    dishId: uuid('dish_id').notNull(),
    channelId: uuid('channel_id').notNull(),
    // Nullable: a price can be set for a channel across every store, or
    // for one store specifically (blocks/pricing.ts's lookup order).
    storeId: uuid('store_id'),
    price: numeric('price').notNull(),
    effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull(),
    provenanceId: uuid('provenance_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.dishId],
      foreignColumns: [dishes.id],
      name: 'dish_prices_dish_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.channelId],
      foreignColumns: [channels.id],
      name: 'dish_prices_channel_id_fkey',
    }),
    // storeId references stores (business-schema.ts) — a different file,
    // so no `.references()` here either; same cross-file FK limitation as
    // quotes.provenanceId and orders.storeId (hand-added in the migration).
  ],
)

// Item 3.38: what a channel keeps of each order. Append-only like
// dishPrices: a new rate is a new row with its own date, so what applied
// last month stays readable. Read through blocks/channel-fee.ts.
export const channelFees = pgTable(
  'channel_fees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => channels.id),
    // Null: every store. FK added by hand in the migration, like
    // dishPrices.storeId.
    storeId: uuid('store_id'),
    // 30 means 30%.
    commissionPercent: numeric('commission_percent').notNull(),
    // Per order, in the business's currency.
    flatFee: numeric('flat_fee').notNull().default('0'),
    effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull(),
    provenanceId: uuid('provenance_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Two rates from the same moment would leave no answer to "which one".
    unique('channel_fees_place_and_time').on(table.tenantId, table.channelId, table.storeId, table.effectiveAt).nullsNotDistinct(),
    check('channel_fees_percent_range', sql`${table.commissionPercent} >= 0 and ${table.commissionPercent} <= 100`),
    check('channel_fees_flat_not_negative', sql`${table.flatFee} >= 0`),
  ],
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
    // Item 3.7: the platform's own order id (nullable — not every order
    // comes from a platform report). Unique per store and channel so
    // importing the same report twice can't create a second order; a
    // `store_id` of NULL is never considered equal to another NULL by
    // Postgres's own unique-constraint semantics, so dedup only actually
    // applies once an order has a store (consistent with store_id being
    // forward-compatible/nullable for now, see above).
    platformOrderId: text('platform_order_id'),
    // All nullable: not every platform report breaks a total down the
    // same way. Each is `numeric` (rule 1), never computed from the
    // others — a report's own subtotal/tax/tip/fees are recorded as given.
    subtotal: numeric('subtotal'),
    tax: numeric('tax'),
    tip: numeric('tip'),
    discount: numeric('discount'),
    platformFees: numeric('platform_fees'),
    netPayout: numeric('net_payout'),
    orderedAt: timestamp('ordered_at', { withTimezone: true }).notNull(),
    provenanceId: uuid('provenance_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.channelId],
      foreignColumns: [channels.id],
      name: 'orders_channel_id_fkey',
    }),
    unique('orders_store_channel_platform_order_id_unique').on(table.storeId, table.channelId, table.platformOrderId),
  ],
)

// Item 3.7: what was actually sold on an order — dish, quantity, the
// price actually charged and the line total, frozen at order time (rule
// 6: a later menu-price change must never alter a past order). A platform
// item that couldn't be matched to a dish keeps `dishId` empty and its
// original text in `rawText` rather than being dropped or guessed.
// Modifiers (spice level, add-ons) aren't modelled structurally — kept as
// free text in `modifierText`; see plan/backlog.md's Unsorted section.
export const orderLines = pgTable(
  'order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    dishId: uuid('dish_id'),
    rawText: text('raw_text'),
    modifierText: text('modifier_text'),
    quantity: numeric('quantity').notNull(),
    unitPrice: numeric('unit_price').notNull(),
    lineTotal: numeric('line_total').notNull(),
    provenanceId: uuid('provenance_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [orders.id],
      name: 'order_lines_order_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.dishId],
      foreignColumns: [dishes.id],
      name: 'order_lines_dish_id_fkey',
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
  provenanceId: uuid('provenance_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
