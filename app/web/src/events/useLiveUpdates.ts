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

function invalidateForEntityType(queryClient: ReturnType<typeof useQueryClient>, entityTypeKey: string): void {
  const prefixes = QUERY_KEY_PREFIXES[entityTypeKey]
  if (!prefixes) {
    void queryClient.invalidateQueries()
    return
  }
  for (const prefix of prefixes) void queryClient.invalidateQueries({ queryKey: [prefix] })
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
      invalidateForEntityType(queryClientRef.current, entityTypeKey)
    })
    source.addEventListener('resync', () => {
      void queryClientRef.current.invalidateQueries()
    })
    source.addEventListener('offline', () => setLive(false))

    return () => source.close()
  }, [tenantId])

  return { live }
}
