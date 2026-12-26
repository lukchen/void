import { PgBoss } from 'pg-boss'
import { env } from '../env.js'

// The queue both kinds of Trigger fire through — see src/jobs/triggers.ts.
export const TRIGGER_QUEUE = 'trigger-fire'

// pg-boss keeps its own schema (jobs, schedules) in the SAME Postgres
// instance (`env.DATABASE_URL`) — no second datastore, per the stack
// rules. Confirmed before adding the dependency (item 2.8's PR
// description/plan/history.md): actively maintained (CI, coverage,
// Supabase itself sponsors it), Node >=22.12 and Postgres >=13 (we run
// both), `npm audit` found zero vulnerabilities in it.
//
// One process-wide instance — `startBoss` is idempotent so the HTTP
// server (src/index.ts) and tests can both call it without double-starting.
let boss: PgBoss | null = null

export async function startBoss(): Promise<PgBoss> {
  if (boss) return boss
  const instance = new PgBoss(env.DATABASE_URL)
  instance.on('error', (error) => console.error('pg-boss error', error))
  await instance.start()
  await instance.createQueue(TRIGGER_QUEUE)
  boss = instance
  return instance
}

export async function stopBoss(): Promise<void> {
  if (!boss) return
  await boss.stop()
  boss = null
}

// Item 3.15's Overview page "system status": whether the trigger worker
// is started in this process — a cheap, honest proxy, since this and
// `startBoss` always run in the same long-running process (CLAUDE.md's
// "long-running container... scheduled triggers need a resident
// process").
export function isBossRunning(): boolean {
  return boss !== null
}
