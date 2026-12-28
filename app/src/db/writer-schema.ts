import { sql } from 'drizzle-orm'
import { check, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

// The one path every writer (kernel, AI, and later, user-composed blocks)
// goes through (rule 8, rule 9). A row here is created for every write —
// auto-approved ones are applied immediately and recorded as already
// `approved`; everything else sits as `pending` until a human decides.
//
// `entityTypeKey` + `rowId` point at a catalog entity type and a row in
// its physical table (src/writer/registry.ts maps entity type keys to
// tables). `patch` is a column-key → new-value map; `previousValues` is
// the same shape, snapshotted before an update is applied, so undo can
// restore it exactly.
export const changeRecords = pgTable(
  'change_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    entityTypeKey: text('entity_type_key').notNull(),
    rowId: uuid('row_id').notNull(),
    operation: text('operation').notNull(),
    patch: jsonb('patch').notNull(),
    previousValues: jsonb('previous_values'),
    riskTier: text('risk_tier').notNull(),
    // Item 3.4: why this landed on `riskTier` — the catalog's own static
    // per-field/per-entity setting, the caller flagging this particular
    // call as low-confidence, or both. Null when nothing pushed this
    // toward `confirm` (the common case). A human reviewing `pending`
    // sees *why* this one is waiting, not just that it is.
    riskReasons: jsonb('risk_reasons').$type<string[]>(),
    status: text('status').notNull(),
    proposedBy: text('proposed_by').notNull(),
    proposedAt: timestamp('proposed_at', { withTimezone: true }).notNull().defaultNow(),
    decidedBy: text('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    // Set only on the change record an undo itself creates, pointing back
    // at the change record it undid — so history shows both events linked.
    undoes: uuid('undoes'),
    // Item 3.17: "creating the same record twice after a timeout must be
    // safe" — an AI client that got no response (a dropped connection,
    // not a rejected call) needs to be able to retry the exact same
    // propose() call and get back the record it already created, not a
    // second row. Nullable: most calls don't supply one, and standard SQL
    // treats every NULL as distinct from every other NULL, so a plain
    // UNIQUE would never fire for the common case — the partial index
    // below is what actually enforces "same tenant + entity type + key
    // happens once", same technique as catalog_unit_conversions.
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('change_records_operation_valid', sql`${table.operation} IN ('create', 'update', 'undo')`),
    check(
      'change_records_risk_tier_valid',
      sql`${table.riskTier} IN ('auto', 'confirm')`,
    ),
    check(
      'change_records_status_valid',
      // Item 3.47: a pending change the AI takes back before anyone
      // decides on it — distinct from the owner declining it ('rejected')
      // or reversing one already applied ('undone'); history must tell
      // these three apart.
      sql`${table.status} IN ('pending', 'approved', 'rejected', 'undone', 'withdrawn')`,
    ),
    uniqueIndex('change_records_idempotency_key_unique')
      .on(table.tenantId, table.entityTypeKey, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
  ],
)
