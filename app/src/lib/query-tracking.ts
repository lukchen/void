import type { Pool } from 'pg'

// Item 3.52: "speed is part of correct." A query count is the same on
// every machine, unlike a millisecond budget on a shared CI runner — so
// this counts queries, and names any that ran more than once with the
// exact same text and parameters (the same row, read again for no reason)
// instead of timing anything.
export interface QueryTrackingResult<T> {
  result: T
  total: number
  repeats: { text: string; params: unknown[]; count: number }[]
}

function queryTextAndParams(args: unknown[]): { text: string; params: unknown[] } {
  const first = args[0]
  // node-postgres accepts either a plain text string with params as the
  // second positional argument, or a `{ text, values }` config object with
  // no second argument — but drizzle's node-postgres driver calls it with
  // a config object (`{ text, rowMode, types }`, no `values`) *and* params
  // as the second argument, so params must be read from args[1] first,
  // falling back to `values` only for the plain config-object call style.
  if (Array.isArray(args[1])) {
    const text = first && typeof first === 'object' && 'text' in (first as Record<string, unknown>) ? (first as { text: string }).text : String(first ?? '')
    return { text, params: args[1] as unknown[] }
  }
  if (first && typeof first === 'object' && 'text' in (first as Record<string, unknown>)) {
    const config = first as { text: string; values?: unknown[] }
    return { text: config.text, params: config.values ?? [] }
  }
  return { text: String(first ?? ''), params: [] }
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()

// Runs `run`, counting every query `pool` issues during it. Not safe to use
// concurrently with other work on the same `pool` — tests run one at a
// time against it already; the runtime middleware (index.ts) uses
// AsyncLocalStorage instead, for the same reason.
export async function trackQueries<T>(pool: Pick<Pool, 'query'>, run: () => Promise<T>): Promise<QueryTrackingResult<T>> {
  const seen = new Map<string, { text: string; params: unknown[]; count: number }>()
  let total = 0
  const original = pool.query.bind(pool)
  // @ts-expect-error — counting calls for the duration of `run`, not changing what they do
  pool.query = (...args: unknown[]) => {
    total++
    const { text, params } = queryTextAndParams(args)
    const key = JSON.stringify([normalize(text), params])
    const entry = seen.get(key)
    if (entry) entry.count++
    else seen.set(key, { text: normalize(text), params, count: 1 })
    // @ts-expect-error — see above
    return original(...args)
  }
  try {
    const result = await run()
    return { result, total, repeats: [...seen.values()].filter((entry) => entry.count > 1) }
  } finally {
    pool.query = original
  }
}

export function describeRepeats(repeats: QueryTrackingResult<unknown>['repeats']): string {
  return repeats.map((repeat) => `  ${repeat.count}× ${repeat.text} ${JSON.stringify(repeat.params)}`).join('\n')
}
