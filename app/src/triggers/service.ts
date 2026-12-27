import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { z } from 'zod'
import { runCalculationField } from '../features/calculation.js'
import { triggerFirings, triggers } from '../db/schema.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class TriggerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TriggerError'
  }
}

export type TriggerRecord = typeof triggers.$inferSelect

const conditionOperator = z.enum(['gt', 'gte', 'lt', 'lte'])

// Reads through a Calculation block (2.5) for its current value — never a
// raw query against the core tables (rule 4) — then compares it to a
// fixed threshold. No general WHERE-clause DSL: one block call, one
// comparison, is all this item's acceptance case (牛腩's cost) needs.
const triggerCondition = z.object({
  block_key: z.string().min(1),
  params: z.record(z.string(), z.unknown()),
  result_field: z.string().min(1),
  operator: conditionOperator,
  threshold: z.string().min(1),
})

export async function loadTrigger(db: Database, tenantId: string, key: string): Promise<TriggerRecord> {
  const [row] = await db
    .select()
    .from(triggers)
    .where(and(eq(triggers.tenantId, tenantId), eq(triggers.key, key)))
    .limit(1)
  if (!row) throw new TriggerError(`no trigger "${key}"`)
  return row
}

function compare(value: Decimal, threshold: Decimal, operator: z.infer<typeof conditionOperator>): boolean {
  switch (operator) {
    case 'gt':
      return value.greaterThan(threshold)
    case 'gte':
      return value.greaterThanOrEqualTo(threshold)
    case 'lt':
      return value.lessThan(threshold)
    case 'lte':
      return value.lessThanOrEqualTo(threshold)
  }
}

async function recordFiring(
  db: Database,
  tenantId: string,
  trigger: TriggerRecord,
  details: Record<string, unknown> | null,
): Promise<void> {
  const firedAt = new Date()
  await db.insert(triggerFirings).values({ tenantId, triggerId: trigger.id, firedAt, details })
  await db.update(triggers).set({ lastFiredAt: firedAt }).where(eq(triggers.id, trigger.id))
}

// Checks a condition Trigger once and returns whether *this* check caused
// it to fire. Fires only on a false -> true transition of the condition —
// the acceptance case's "does not re-fire on every check while it stays
// crossed" — tracked by `lastEvaluatedTrue`, which this updates on every
// call regardless of whether it fires, so the next call always compares
// against this check's result, not some earlier one.
export async function checkConditionTrigger(db: Database, tenantId: string, key: string): Promise<boolean> {
  const trigger = await loadTrigger(db, tenantId, key)
  if (trigger.kind !== 'condition') throw new TriggerError(`trigger "${key}" is not a condition trigger`)
  const condition = triggerCondition.parse(trigger.condition)

  const field = await runCalculationField(db, tenantId, condition.block_key, condition.params, condition.result_field)
  // Comparing part of a cost to a threshold would say "still fine" when
  // nobody knows. The last known state stays as it was.
  if (field.incomplete) throw new TriggerError(`trigger "${key}" cannot be checked: ${field.incomplete}`)
  const value = new Decimal(field.value as string)
  const threshold = new Decimal(condition.threshold)
  const isTrueNow = compare(value, threshold, condition.operator)

  const shouldFire = isTrueNow && !trigger.lastEvaluatedTrue
  if (shouldFire) {
    await recordFiring(db, tenantId, trigger, { value: value.toString(), threshold: condition.threshold, operator: condition.operator })
  }
  await db.update(triggers).set({ lastEvaluatedTrue: isTrueNow }).where(eq(triggers.id, trigger.id))

  return shouldFire
}

// Fires a schedule Trigger unconditionally — called once per cron tick
// (the pg-boss job handler, src/jobs/triggers.ts), never by a human
// deciding "now".
export async function fireScheduleTrigger(db: Database, tenantId: string, key: string): Promise<void> {
  const trigger = await loadTrigger(db, tenantId, key)
  if (trigger.kind !== 'schedule') throw new TriggerError(`trigger "${key}" is not a schedule trigger`)
  await recordFiring(db, tenantId, trigger, null)
}
