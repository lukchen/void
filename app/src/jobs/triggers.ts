import type { PgBoss } from 'pg-boss'
import { db } from '../db/client.js'
import { checkConditionTrigger, fireScheduleTrigger, loadTrigger } from '../triggers/service.js'
import { TRIGGER_QUEUE } from './boss.js'

interface TriggerFireJobData {
  tenantId: string
  triggerKey: string
}

// One queue, one worker, for both kinds of Trigger: the job payload only
// names which tenant+trigger to run — what actually happens (fire
// unconditionally vs. check a condition) is read from the trigger's own
// `kind` inside the handler, not chosen by whoever scheduled the job. That
// keeps scheduling code (below) identical for both kinds.
export async function registerTriggerWorker(boss: PgBoss): Promise<void> {
  await boss.work<TriggerFireJobData>(TRIGGER_QUEUE, async ([job]) => {
    const { tenantId, triggerKey } = job!.data
    const trigger = await loadTrigger(db, tenantId, triggerKey)
    if (trigger.kind === 'schedule') {
      await fireScheduleTrigger(db, tenantId, triggerKey)
    } else {
      await checkConditionTrigger(db, tenantId, triggerKey)
    }
  })
}

// Wires a Trigger's `schedule` cron expression into pg-boss so it runs on
// its own, with no human kicking it off — the acceptance case's core
// requirement. `key: trigger.id` makes this idempotent per Trigger
// (re-registering the same Trigger updates its existing schedule rather
// than creating a second one).
//
// Not called automatically when a Trigger is created through the Writer
// (writer/registry.ts) — that would couple the generic Writer to one
// entity type's side effect. A caller (today: tests; later: whatever
// flow creates a Trigger) calls this explicitly right after. Known v1
// gap, flagged rather than silently built further: nothing reconciles
// existing Triggers with pg-boss's own schedule table on a cold start.
export async function scheduleTrigger(boss: PgBoss, tenantId: string, trigger: { id: string; key: string; schedule: string }): Promise<void> {
  const data: TriggerFireJobData = { tenantId, triggerKey: trigger.key }
  await boss.schedule(TRIGGER_QUEUE, trigger.schedule, data, { key: trigger.id })
}

export async function unscheduleTrigger(boss: PgBoss, trigger: { id: string }): Promise<void> {
  await boss.unschedule(TRIGGER_QUEUE, trigger.id)
}
