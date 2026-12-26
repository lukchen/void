import { sql } from 'drizzle-orm'
import { boolean, check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

// Item 3.6: until now a "tenant" was only ever an id in a header — nothing
// in the database said what one actually was, or who could act as one.
//
// A business IS a tenant: `businesses.id` is the exact value every other
// table's `tenant_id` column already holds, so this is deliberately the
// one table that does NOT itself carry a `tenant_id` (rule 7's one named
// exception — there is nothing for the root of the tenant hierarchy to
// point at but itself).
export const businesses = pgTable('businesses', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  defaultLanguage: text('default_language').notNull().default('zh'),
  currency: text('currency').notNull().default('USD'),
  timezone: text('timezone').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// Belongs to one business; orders and expenses happen at a store, and a
// dish's price can vary per store (item 3.7). `tenantId` (not `businessId`)
// matches every other core table's column name, and — unlike the choice
// made for `quotes.provenanceId` — stores and businesses are both defined
// in this one file, so a real FK is possible here, not a hand-added one.
//
// Never deleted, only deactivated (`active`): an old order or expense must
// keep pointing at the store it actually happened at.
export const stores = pgTable(
  'stores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    name: text('name').notNull(),
    address: text('address'),
    timezone: text('timezone').notNull(),
    active: boolean('active').notNull().default(true),
    // Item 3.8: nullable, no `.references()` — provenance lives in
    // provenance-schema.ts, a different file (same cross-file FK
    // limitation as quotes.provenanceId; hand-added in the migration).
    provenanceId: uuid('provenance_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [businesses.id],
      name: 'stores_tenant_id_fkey',
    }),
  ],
)

// Deliberately NOT tenant-scoped (rule 7's other named exception): one
// person can belong to more than one business (confirmed with the user
// before 3.6 started — see plan/history.md), so a user cannot be owned by
// a single tenant the way ingredients or orders are. Which businesses a
// user can act in, and as what, is entirely `memberships`' job.
//
// Login itself (session cookies, rate limiting) is item 3.9 — this table
// only needs to exist now because 3.6's own CLI creates the first owner
// and sets their password.
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    name: text('name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('users_email_unique').on(table.email)],
)

// The bridge between a business-less user and a business-scoped business:
// this row itself IS tenant data (a business's own member list), so it
// carries `tenantId` like any other business table, even though it is not
// registered in the catalog or routed through the Writer (adding or
// removing a member is an access-control operation, not a business-data
// write rule 8's pending/risk-tier model is about).
export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [businesses.id],
      name: 'memberships_tenant_id_fkey',
    }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'memberships_user_id_fkey',
    }),
    unique('memberships_tenant_user_unique').on(table.tenantId, table.userId),
    check('memberships_role_valid', sql`${table.role} IN ('owner', 'staff')`),
  ],
)
