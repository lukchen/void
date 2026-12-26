import { env } from './env.js'

function isLoopbackHostname(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
}

// A bare hostname (env.HOST, or a `Host:` request header's left side) and
// a full connection string (DATABASE_URL) need different parsing to get
// at the same question: "is this loopback?" — `new URL()` requires a
// scheme, so a bare hostname gets one bolted on just to reuse its
// hostname-parsing instead of hand-rolling it twice.
function hostnameOf(value: string): string | null {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname
  } catch {
    return null
  }
}

// Item 3.18/3.19: "local mode means HOST is loopback and the database is
// on this machine" — the one definition both the HTTP layer (3.18's
// no-login flow) and the MCP stdio connection (3.19's no-token flow)
// import, so it can never drift between the two surfaces. Pulled out as a
// pure function of its inputs so it's unit-testable without depending on
// `process.env` (see tests/local-mode.test.ts) — `isLocalMode` below is
// the one real caller, computed once at startup like `env` itself.
export function computeIsLocalMode(host: string, databaseUrl: string): boolean {
  if (!isLoopbackHostname(host)) return false
  const dbHost = hostnameOf(databaseUrl)
  return dbHost !== null && isLoopbackHostname(dbHost)
}

export const isLocalMode: boolean = computeIsLocalMode(env.HOST, env.DATABASE_URL)

// Item 3.18: "without a login, any website open in the browser could call
// the local app... reject requests whose Host is not localhost/127.0.0.1
// or whose Origin is a different site." `Host` guards against DNS
// rebinding (a page whose own hostname resolves to 127.0.0.1 would still
// send that hostname, not "localhost", as its request's `Host`); `Origin`
// guards the ordinary case of a different open tab's script fetching this
// origin. Both are only checked when actually present, never required: a
// real HTTP request always carries a Host, so a request with none is one
// this app's own test harness made directly against the Hono app object
// (bypassing the real @hono/node-server adapter, which always supplies
// one) — never a real client, let alone an attacker's, since neither a
// browser nor any HTTP library lets a caller omit it. Browsers likewise
// omit Origin for plain same-origin navigations, and most non-browser
// clients never send one at all.
export function isAllowedLocalRequest(hostHeader: string | undefined, originHeader: string | undefined): boolean {
  if (hostHeader) {
    const host = hostnameOf(hostHeader)
    if (!host || !isLoopbackHostname(host)) return false
  }

  if (originHeader) {
    const origin = hostnameOf(originHeader)
    if (!origin || !isLoopbackHostname(origin)) return false
  }

  return true
}
