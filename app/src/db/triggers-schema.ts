import { sql } from 'drizzle-orm'
import { boolean, check, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

// A Trigger is catalog data (item 2.8): either a condition (reads through
// a Calculation block, 2.5) or a schedule, plus "what it fires" — for v1,
// nothing more than a row in trigger_firings below (2.9/Output wiring is
// its own item, not pulled in here).
//
// Both kinds carry `schedule` (a cron expression): for 'schedule' kind
// it's literally when this fires. For 'condition' kind it's how often the
// condition gets *checked* — whether a check actually fires is still
// conditional, tracked by `lastEvaluatedTrue` (see
// checkConditionTrigger in src/triggers/service.ts).
export const triggers = pgTable(
  'triggers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull(),
    key: text('key').notNull(),
    nameZh: text('name_zh'),
    nameEn: text('name_en'),
    descriptionZh: text('description_zh'),
    descriptionEn: text('description_en'),
    kind: text('kind').notNull(),
    schedule: text('schedule').notNull(),
    condition: jsonb('condition'),
    // Edge-detection state for condition triggers — was the condition true
    // as of the last check? Read and written only by checkConditionTrigger,
    // never through the Writer (not a catalog field — see
    // catalog/trigger-entities.ts): this is bookkeeping the check
    // mechanism keeps for itself, not business data a human or the AI
    // edits.
    lastEvaluatedTrue: boolean('last_evaluated_true').notNull().default(false),
    lastFiredAt: timestamp('last_fired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('triggers_tenant_key').on(table.tenantId, table.key),
    check('triggers_kind_valid', sql`${table.kind} IN ('schedule', 'condition')`),
    check('triggers_schedule_kind_has_no_condition', sql`${table.kind} <> 'schedule' OR ${table.condition} IS NULL`),
    check('triggers_condition_kind_requires_condition', sql`${table.kind} <> 'condition' OR ${table.condition} IS NOT NULL`),
  ],
)

// Append-only log of actual firings (not every check) — "nothing more
// than recording that it fired" is this item's full v1 scope for "what a
// Trigger fires". 2.9 (Output) hooks onto new rows here to actually notify
// someone; deliberately not built yet.
export const triggerFirings = pgTable('trigger_firings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  triggerId: uuid('trigger_id').notNull(),
  firedAt: timestamp('fired_at', { withTimezone: true }).notNull().defaultNow(),
  details: jsonb('details'),
})
