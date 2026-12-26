import { EventEmitter } from 'node:events'
import { Client } from 'pg'
import { z } from 'zod'
import { env } from '../env.js'
import { EVENTS_CHANNEL, type ChangePayload } from './notify.js'

const changePayload = z.object({
  tenantId: z.string(),
  entityTypeKey: z.string(),
  operation: z.string(),
})

// Item 3.12: a dedicated connection that does nothing but `LISTEN` —
// unlike the pool (db/client.ts), a connection holding a LISTEN can't be
// handed back and reused for ordinary queries, so this is deliberately
// its own `pg.Client`, not borrowed from the pool. Reconnects with a
// fixed backoff on any drop (network blip or the database itself
// restarting) — "recovers with nothing missed" doesn't come from this
// class replaying anything (NOTIFY has no memory), it comes from the
// hub telling every connected browser to do a full refetch the moment
// this reconnects (hub.ts's 'connected' handler).
export class ChangeListener extends EventEmitter {
  private client: Client | null = null
  private stopped = false
  private reconnectTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly connectionString: string,
    private readonly reconnectDelayMs = 1000,
  ) {
    super()
  }

  async start(): Promise<void> {
    this.stopped = false
    await this.connect()
  }

  // Exposed for tests to simulate a dropped connection (via
  // pg_terminate_backend) without pg's own TypeScript definitions
  // declaring `processID` — it's set at connect time regardless.
  get processId(): number | null {
    return this.client ? (this.client as unknown as { processID: number }).processID : null
  }

  // Item 3.15's Overview page "system status" ("live connection").
  get isConnected(): boolean {
    return this.client !== null
  }

  private async connect(): Promise<void> {
    const client = new Client({ connectionString: this.connectionString })
    client.on('notification', (message) => {
      if (message.channel !== EVENTS_CHANNEL || !message.payload) return
      const parsed = changePayload.safeParse(JSON.parse(message.payload))
      if (!parsed.success) return
      this.emit('change', parsed.data as ChangePayload)
    })
    client.on('error', () => this.scheduleReconnect())
    client.on('end', () => this.scheduleReconnect())

    await client.connect()
    await client.query(`LISTEN ${EVENTS_CHANNEL}`)
    this.client = client
    this.emit('connected')
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return
    this.client = null
    this.emit('disconnected')
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.stopped) this.connect().catch(() => this.scheduleReconnect())
    }, this.reconnectDelayMs)
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    const client = this.client
    this.client = null
    if (client) await client.end().catch(() => {})
  }
}

// One process-wide instance, same idempotent-singleton shape as
// jobs/boss.ts's startBoss/stopBoss — the HTTP server and tests can both
// call these without double-starting.
let listener: ChangeListener | null = null

export async function startEventListener(): Promise<ChangeListener> {
  if (listener) return listener
  const instance = new ChangeListener(env.DATABASE_URL)
  await instance.start()
  listener = instance
  return instance
}

export async function stopEventListener(): Promise<void> {
  if (!listener) return
  await listener.stop()
  listener = null
}

// Reads current state only — unlike `ensureEventListener` (src/index.ts),
// never lazily starts one. A `GET /overview` call before any browser has
// opened `/events` should honestly report "not connected", not force a
// LISTEN connection into existence as a side effect of a status check.
export function isEventListenerConnected(): boolean {
  return listener !== null && listener.isConnected
}
