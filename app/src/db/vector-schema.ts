import { jsonb, pgTable, text, timestamp, unique, uuid, vector } from 'drizzle-orm/pg-core'

// OpenAI's text-embedding-3-small — item 1.7's chosen provider (see
// plan/history.md 2026-12-25). Fixed at this dimension because pgvector's
// index needs to know the vector size up front; switching models later
// means a new migration, not a config change.
export const EMBEDDING_DIMENSIONS = 1536

// The vector-index layer (rule 4): semantic vectors over any entity's text
// fields, kept separate from the entity types themselves so indexing one
// doesn't need a migration. Not catalog-registered and not Writer-routed —
// like `trigger_firings` (2.8), this is bookkeeping the mechanism keeps for
// itself, not business data a human or AI edits directly.
export const entityEmbeddings = pgTable(
  'entity_embeddings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    entityTypeKey: text('entity_type_key').notNull(),
    entityId: uuid('entity_id').notNull(),
    fieldKey: text('field_key').notNull(),
    text: text('text').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Re-indexing the same field overwrites its one row rather than
    // accumulating stale duplicates from earlier edits.
    unique('entity_embeddings_tenant_entity_field').on(table.tenantId, table.entityTypeKey, table.entityId, table.fieldKey),
  ],
  // No ANN index (HNSW/IVFFlat) yet — a sequential cosine-distance scan is
  // plenty fast at NoodleFan's scale (hundreds of rows). Add one, as its
  // own migration, once real row counts make it worth the complexity.
)

// A resolved match between a free-text name (an invoice line, a raw
// ingredient name typed by a human or an AI) and an existing entity row.
// Catalog-registered as 'entity_alias' and routed through the Writer (rule
// 8/9) — merging two identities is a judgment call, not bookkeeping, so it
// gets the same pending/undo path as any other write, always `confirm`
// tier regardless of how confident the match was (see src/vector/service.ts
// for why resolution itself never auto-merges).
export const entityAliases = pgTable(
  'entity_aliases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    entityTypeKey: text('entity_type_key').notNull(),
    entityId: uuid('entity_id').notNull(),
    aliasText: text('alias_text').notNull(),
    // How the match was found and at what confidence — not used by any
    // logic, kept so a human reviewing `pending` can see why this merge
    // was proposed.
    details: jsonb('details'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('entity_aliases_tenant_entity_alias').on(table.tenantId, table.entityTypeKey, table.entityId, table.aliasText)],
)
