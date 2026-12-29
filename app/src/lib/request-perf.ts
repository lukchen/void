import { AsyncLocalStorage } from 'node:async_hooks'
import type { Pool } from 'pg'

// Item 3.52: "a request over 1 s is written to the local log with its
// path, time and query count... no data values in the log" — path and
// method only, never a request body, query string or row value, and
// never which tenant: this runs once per process, serving every tenant a
// hosted instance has, the same as the system-status facts already on
// this page (overview/service.ts's jobWorker/liveConnection booleans).
export interface SlowRequest {
  method: string
  path: string
  ms: number
  queryCount: number
  at: string
}

const SLOW_REQUEST_THRESHOLD_MS = 1000
const MAX_SLOW_REQUESTS = 50

const slowRequests: SlowRequest[] = []
const requestQueryCount = new AsyncLocalStorage<{ count: number }>()

export function recordSlowRequest(entry: SlowRequest): void {
  slowRequests.unshift(entry)
  slowRequests.length = Math.min(slowRequests.length, MAX_SLOW_REQUESTS)
}

export function getSlowRequests(): SlowRequest[] {
  return slowRequests
}

// Counts every query issued while `run` is in flight, including ones
// started from callbacks or awaited work nested inside it — tracking by
// async context, not by wrapping one call, is what lets this live
// alongside concurrent requests (tests instead use query-tracking.ts's
// simpler wrap-and-restore, since they run one at a time).
export async function withQueryCounting<T>(run: () => Promise<T>): Promise<{ result: T; queryCount: number }> {
  const store = { count: 0 }
  const result = await requestQueryCount.run(store, run)
  return { result, queryCount: store.count }
}

// Called once, at startup, before any request begins — every query made
// through this pool for the rest of the process's life increments
// whichever request's AsyncLocalStorage context is current, if any.
export function trackPoolQueriesForRequests(pool: Pool): void {
  const original = pool.query.bind(pool)
  // @ts-expect-error — counting calls, not changing what they do
  pool.query = (...args: unknown[]) => {
    const store = requestQueryCount.getStore()
    if (store) store.count++
    // @ts-expect-error — see above
    return original(...args)
  }
}

export { SLOW_REQUEST_THRESHOLD_MS }
