import { sql } from 'drizzle-orm'
import { check, customType, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// Rule 4 (raw files): accept anything, never mutate, always carry source +
// timestamp. Postgres has no first-class binary column helper in Drizzle,
// so `bytea` is defined as a custom type here rather than pulling in a
// second datastore (object storage) before a deploy target is decided —
// see plan/history.md's "still open" list.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea'
  },
})

// `kind` is deliberately free text, not a hardcoded enum (rule 3): a new
// kind of raw file (a photo, a chat export, a voice memo) should never
// need a migration.
export const rawFiles = pgTable(
  'raw_files',
  {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  kind: text('kind').notNull(),
  originalName: text('original_name').notNull(),
  mimeType: text('mime_type').notNull(),
  // Null for a link (item 3.32): the document stays where it is, `url`
  // points at it.
  content: bytea('content'),
  url: text('url'),
  // Item 3.16: sha256 of `content`, hex-encoded — lets the Import page
  // warn about a re-upload of the same file. Only the Import page's own
  // upload path computes this (nullable, so a raw_file the AI creates
  // directly via `create_raw_file` without supplying one is simply never
  // matched against — see plan/backlog.md's Unsorted).
  contentHash: text('content_hash'),
  // A correction never overwrites a row — it inserts a new one pointing
  // back at the row it replaces. The old row is left exactly as it was.
  supersedesId: uuid('supersedes_id'),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('raw_files_content_or_url', sql`${table.content} IS NOT NULL OR ${table.url} IS NOT NULL`),
    // The UI opens this on click, so never `javascript:` or the like.
    check('raw_files_url_http', sql`${table.url} IS NULL OR ${table.url} ~* '^https?://'`),
  ],
)

// Where a business value came from: either a line within a raw file, or a
// human who typed it in directly. Every business value is meant to carry
// a reference to one of these (rule 9) — quotes.provenance_id is the
// first table wired up; extending the same pattern to other core-table
// columns is follow-on work, not blocked by anything here.
export const provenance = pgTable(
  'provenance',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    source: text('source').notNull(),
    rawFileId: uuid('raw_file_id').references(() => rawFiles.id),
    locator: text('locator'),
    enteredBy: text('entered_by'),
    enteredAt: timestamp('entered_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('provenance_source_valid', sql`${table.source} IN ('raw_file', 'manual')`),
    check(
      'provenance_raw_file_requires_raw_file_id',
      sql`${table.source} <> 'raw_file' OR ${table.rawFileId} IS NOT NULL`,
    ),
    check(
      'provenance_manual_requires_entered_by',
      sql`${table.source} <> 'manual' OR ${table.enteredBy} IS NOT NULL`,
    ),
  ],
)
