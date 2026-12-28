import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

// Item 3.12: which react-query key(s) a given entity type's "changed"
// event should refetch. An entity type with no entry here (most of
// them — most list pages don't exist yet, items 3.14+) falls back to
// invalidating every query: broader than necessary, but still correct,
// and cheap given how little is cached before those pages exist.
const QUERY_KEY_PREFIXES: Record<string, string[]> = {
  store: ['stores'],
  // Item 3.13: the pending queue page and the nav badge both key their
  // queries off this prefix. Also feeds item 3.15's Overview page
  // (needed attention's pending-changes count, recent activity).
  change_record: ['pending-changes', 'overview'],
  // Item 3.15: a new order updates the Overview page's sales/needed-
  // attention sections within the 2s the acceptance text asks for.
  order: ['overview'],
  order_line: ['overview'],
  // Item 3.16: a raw_file's own create (an upload) and batch_create's own
  // notify after processing rows against it (src/tools/batch.ts) both use
  // this entity type key — the Import page's file list and detail view
  // key their queries off `['import', ...]`, and `lastFileReceivedAt`
  // (3.15's System Status) off `['overview', ...]`.
  raw_file: ['import', 'overview'],
}

// Item 3.43 (checked 2026-12-28): the Overview page's own needed-attention
// query is the expensive one (costs every dish) — "every write starts it
// again before the last one finished" when the AI enters a burst of
// changes (e.g. 200 platform prices), each one re-triggering it before the
// last refetch even lands. Every other prefix here is cheap and should
// stay instant, so only `overview` is debounced: a burst within
// `OVERVIEW_DEBOUNCE_MS` of each other becomes one refetch, not N.
const OVERVIEW_DEBOUNCE_MS = 500

function invalidateForEntityType(queryClient: ReturnType<typeof useQueryClient>, entityTypeKey: string, overviewTimer: { current: ReturnType<typeof setTimeout> | null }): void {
  const prefixes = QUERY_KEY_PREFIXES[entityTypeKey]
  if (!prefixes) {
    void queryClient.invalidateQueries()
    return
  }
  for (const prefix of prefixes) {
    if (prefix !== 'overview') {
      void queryClient.invalidateQueries({ queryKey: [prefix] })
      continue
    }
    if (overviewTimer.current !== null) clearTimeout(overviewTimer.current)
    overviewTimer.current = setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['overview'] }), OVERVIEW_DEBOUNCE_MS)
  }
}

// Item 3.12: "whoever makes a change... open pages reflect it by
// themselves", over one SSE connection per tenant. `live` drives the
// "not live" indicator (NavShell) while disconnected; every (re)connect
// — including the very first one — triggers a full refetch, which is
// how "recovers with nothing missed" holds even though NOTIFY itself
// has no memory of what happened while disconnected.
export function useLiveUpdates(tenantId: string | undefined): { live: boolean } {
  const queryClient = useQueryClient()
  const [live, setLive] = useState(true)
  const queryClientRef = useRef(queryClient)
  queryClientRef.current = queryClient
  const overviewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!tenantId) return
    setLive(true)

    const source = new EventSource(`/events?tenantId=${encodeURIComponent(tenantId)}`)

    source.onopen = () => {
      setLive(true)
      void queryClientRef.current.invalidateQueries()
    }
    source.onerror = () => setLive(false)

    source.addEventListener('changed', (event) => {
      const { entityTypeKey } = JSON.parse((event as MessageEvent).data) as { entityTypeKey: string }
      invalidateForEntityType(queryClientRef.current, entityTypeKey, overviewTimer)
    })
    source.addEventListener('resync', () => {
      void queryClientRef.current.invalidateQueries()
    })
    source.addEventListener('offline', () => setLive(false))

    return () => {
      source.close()
      if (overviewTimer.current !== null) clearTimeout(overviewTimer.current)
    }
  }, [tenantId])

  return { live }
}
