import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

// Item 3.12: one Postgres channel for every tenant and entity type — the
// listener side (listener.ts) filters by tenant/entity after receiving,
// since LISTEN/NOTIFY channels aren't themselves scoped. The payload
// carries ids only (tenant, entity type, operation), never business
// values — a price change is never visible on this channel, only "a
// dish_price changed, go refetch".
export const EVENTS_CHANNEL = 'void_events'

export interface ChangePayload {
  tenantId: string
  entityTypeKey: string
  operation: string
}

function buildPayload(payload: ChangePayload): string {
  return JSON.stringify(payload)
}

type Database = NodePgDatabase<Record<string, unknown>>

// For Writer (writer/service.ts) — `db` here may already be a
// transaction, so this runs as part of whatever that transaction is,
// satisfying "notify inside the same transaction as the write: nothing
// is announced that did not commit".
export async function notifyChange(db: Database, payload: ChangePayload): Promise<void> {
  await db.execute(sql`SELECT pg_notify(${EVENTS_CHANNEL}, ${buildPayload(payload)})`)
}

// For the graph layer (graph/service.ts), which writes through a raw
// `pg` client/pool rather than Drizzle.
export async function notifyChangeRaw(
  client: { query: (text: string, params?: unknown[]) => Promise<unknown> },
  payload: ChangePayload,
): Promise<void> {
  await client.query('SELECT pg_notify($1, $2)', [EVENTS_CHANNEL, buildPayload(payload)])
}
