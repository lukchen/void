import { sql } from 'drizzle-orm'
import { check, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// Item 3.16: `batch_create`'s own record of what it did against one
// raw_file. Not routed through the Writer (rule 8's pending/risk-tier
// step is for business data the AI/user proposes to change; this is the
// system's own bookkeeping of what already happened) — the same tier as
// `change_records` itself, which also sits outside writer/registry.ts's
// map and is written directly.
export const importRuns = pgTable('import_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  // References rawFiles (provenance-schema.ts) — a different file, so no
  // `.references()` here; same cross-file FK limitation as
  // quotes.provenanceId and orders.storeId (hand-added in the migration).
  rawFileId: uuid('raw_file_id').notNull(),
  entityTypeKey: text('entity_type_key').notNull(),
  // 'create', or 'update' for a batch_update call (item 3.40).
  operation: text('operation').notNull().default('create'),
  proposedBy: text('proposed_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// One row per row `batch_create` attempted. `rowData` is the row exactly
// as submitted (before coerceFieldTypes/attachProvenance) — so a failed
// row can be corrected and resubmitted to batch_create as-is, not
// reconstructed from a post-processed patch. `rowId` is the entity row
// (and change_records row — Writer assigns one id for both) created for
// an 'approved'/'pending' outcome; null for 'error', where nothing was
// created.
export const importRunRows = pgTable(
  'import_run_rows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    importRunId: uuid('import_run_id')
      .notNull()
      .references(() => importRuns.id),
    rowIndex: integer('row_index').notNull(),
    status: text('status').notNull(),
    rowId: uuid('row_id'),
    // For an update only: which change to the row this was, since the row
    // has others.
    changeRecordId: uuid('change_record_id'),
    rowData: jsonb('row_data').notNull(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('import_run_rows_status_valid', sql`${table.status} IN ('approved', 'pending', 'error')`)],
)
