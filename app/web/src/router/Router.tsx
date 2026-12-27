import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Page = 'overview' | 'pending' | 'data' | 'import' | 'settings'
const PAGES: Page[] = ['overview', 'pending', 'data', 'import', 'settings']

interface RouterContextValue {
  page: Page
  // What is open within the page: /pending/<sub>.
  sub: string | null
  params: URLSearchParams
  navigate: (page: Page, sub?: string) => void
  setParams: (updater: (params: URLSearchParams) => void) => void
}

const RouterContext = createContext<RouterContextValue | null>(null)

function pageFromPath(pathname: string): Page {
  const segment = pathname.replace(/^\//, '').split('/')[0] ?? ''
  return (PAGES as string[]).includes(segment) ? (segment as Page) : 'overview'
}

// Item 3.10: "the selection lives in the URL, so a reload or a shared
// link shows the same thing". No router dependency (the stack table
// names React/Vite/TanStack Query/Table, nothing for routing) — five
// fixed top-level pages plus a couple of query params is little enough
// to hand-roll on plain history.pushState.
export function RouterProvider({ children }: { children: ReactNode }) {
  const [, setTick] = useState(0)
  const rerender = () => setTick((n) => n + 1)

  useEffect(() => {
    window.addEventListener('popstate', rerender)
    return () => window.removeEventListener('popstate', rerender)
  }, [])

  const page = pageFromPath(window.location.pathname)
  const segment = window.location.pathname.split('/')[2]
  const sub = segment ? decodeURIComponent(segment) : null
  const params = new URLSearchParams(window.location.search)

  const navigate = (nextPage: Page, nextSub?: string) => {
    const search = window.location.search
    window.history.pushState(null, '', `/${nextPage}${nextSub ? `/${encodeURIComponent(nextSub)}` : ''}${search}`)
    window.scrollTo(0, 0)
    rerender()
  }

  const setParams = (updater: (params: URLSearchParams) => void) => {
    const next = new URLSearchParams(window.location.search)
    updater(next)
    const search = next.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}`)
    rerender()
  }

  return <RouterContext.Provider value={{ page, sub, params, navigate, setParams }}>{children}</RouterContext.Provider>
}

export function useRouter(): RouterContextValue {
  const value = useContext(RouterContext)
  if (!value) throw new Error('useRouter must be used within a RouterProvider')
  return value
}
