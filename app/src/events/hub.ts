import type { ChangeListener } from './listener.js'
import type { ChangePayload } from './notify.js'

type Sender = (eventName: string, data: unknown) => void | Promise<void>

// A batch of hundreds of rows (item 3.2's batch_create) means hundreds
// of individual notifyChange calls for the same (tenant, entity type) in
// one go — this is what turns that into a single browser-side refetch:
// the first change in a window schedules one broadcast, every other
// change in the same window is a no-op until it fires.
const COALESCE_WINDOW_MS = 150

// Sits between the one process-wide ChangeListener (which only knows
// about Postgres notifications) and however many browsers are currently
// connected to GET /events (index.ts) — subscribed per tenant, since
// "events are filtered by business on the server" (item 3.12's
// acceptance) means a browser never even receives another tenant's
// payload, not just that it's told to ignore it.
export class EventHub {
  private readonly subscribersByTenant = new Map<string, Set<Sender>>()
  private readonly pendingByTenant = new Map<string, Map<string, NodeJS.Timeout>>()

  constructor(
    listener: ChangeListener,
    private readonly coalesceWindowMs: number = COALESCE_WINDOW_MS,
  ) {
    listener.on('change', (payload: ChangePayload) => this.onChange(payload))
    listener.on('disconnected', () => this.broadcastAll('offline', {}))
    // Fires on first connect too, which is harmless — a connecting
    // browser's own first subscription has nothing to resync from yet.
    listener.on('connected', () => this.broadcastAll('resync', {}))
  }

  subscribe(tenantId: string, send: Sender): () => void {
    let subscribers = this.subscribersByTenant.get(tenantId)
    if (!subscribers) {
      subscribers = new Set()
      this.subscribersByTenant.set(tenantId, subscribers)
    }
    subscribers.add(send)
    return () => {
      subscribers.delete(send)
      if (subscribers.size === 0) this.subscribersByTenant.delete(tenantId)
    }
  }

  private onChange(payload: ChangePayload): void {
    let pending = this.pendingByTenant.get(payload.tenantId)
    if (!pending) {
      pending = new Map()
      this.pendingByTenant.set(payload.tenantId, pending)
    }
    if (pending.has(payload.entityTypeKey)) return

    const timer = setTimeout(() => {
      pending!.delete(payload.entityTypeKey)
      this.broadcastTenant(payload.tenantId, 'changed', { entityTypeKey: payload.entityTypeKey })
    }, this.coalesceWindowMs)
    pending.set(payload.entityTypeKey, timer)
  }

  private broadcastTenant(tenantId: string, eventName: string, data: unknown): void {
    const subscribers = this.subscribersByTenant.get(tenantId)
    if (!subscribers) return
    for (const send of subscribers) void send(eventName, data)
  }

  private broadcastAll(eventName: string, data: unknown): void {
    for (const tenantId of this.subscribersByTenant.keys()) this.broadcastTenant(tenantId, eventName, data)
  }
}

let hub: EventHub | null = null

export function getEventHub(listener: ChangeListener): EventHub {
  if (!hub) hub = new EventHub(listener)
  return hub
}

// Tests tear the listener down between files (same pattern as
// jobs/boss.ts's stopBoss) — the hub has to go with it, or a stale hub
// from a previous test file would hold dead listeners.
export function resetEventHub(): void {
  hub = null
}
