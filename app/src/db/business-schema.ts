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
  // Item 3.19: "shows 'connected' once the AI has called in" — set by
  // src/mcp/stdio.ts itself the moment it resolves this business and
  // connects, the same "set when it actually happens, not when it's
  // configured" reasoning as apiTokens.lastUsedAt below. Cleared when the
  // owner uses Settings' remove button, so reconnecting shows the same
  // "not yet connected" state rather than a stale one.
  localAiLastConnectedAt: timestamp('local_ai_last_connected_at', { withTimezone: true }),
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
    // Item 3.10: "remembered per user" — follows the user across devices,
    // so it's a column on the user, not something the browser keeps on
    // its own. `businesses.defaultLanguage` is the business's own default
    // (3.6); this is the signed-in person's own choice, which can differ
    // from it.
    locale: text('locale').notNull().default('zh'),
    // Item 3.19: "with several [real businesses], use the one chosen in
    // Settings" — only meaningful for whichever user local mode resolves
    // to (src/auth/local-owner.ts), but it's a column here rather than a
    // dedicated single-row table because it's exactly that: one person's
    // own choice of which business their local AI connection uses, the
    // same shape as `locale` just above. Nullable: unset until there's
    // more than one real business to choose between.
    localAiTenantId: uuid('local_ai_tenant_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('users_email_unique').on(table.email),
    check('users_locale_valid', sql`${table.locale} IN ('zh', 'en')`),
    foreignKey({
      columns: [table.localAiTenantId],
      foreignColumns: [businesses.id],
      name: 'users_local_ai_tenant_id_fkey',
    }).onDelete('set null'),
  ],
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

// Item 3.9: the cookie's value is a high-entropy opaque secret the client
// holds — only its hash is ever stored here, the same "shown once, kept
// hashed" treatment as a password or an API token below. A session has no
// `tenant_id` of its own: a user can belong to multiple businesses (see
// `users` above), so which business a session acts in is resolved per
// request from `x-tenant-id` plus a `memberships` check, never fixed at
// login.
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'sessions_user_id_fkey',
    }),
    unique('sessions_token_hash_unique').on(table.tokenHash),
  ],
)

// Item 3.9: one row per token, scoped to exactly one business for its
// whole life — "the business is fixed by the token and never chosen by
// the AI" (3.17). The plaintext value is returned once, at creation, and
// never stored; `tokenHash` is all this table ever holds, same reasoning
// as `sessions.tokenHash` above. `revokedAt` instead of deleting the row:
// a revoked token's past writes still need to resolve back to it.
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    name: text('name'),
    createdByUserId: uuid('created_by_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    // Item 3.11: "when each AI last connected" — set each time this token
    // actually resolves (auth/token-service.ts's resolveApiToken), not
    // just when it's created.
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [businesses.id],
      name: 'api_tokens_tenant_id_fkey',
    }),
    foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: 'api_tokens_created_by_user_id_fkey',
    }),
    unique('api_tokens_token_hash_unique').on(table.tokenHash),
  ],
)
