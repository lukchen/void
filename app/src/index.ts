import type { Context } from 'hono'
import { Hono } from 'hono'
import { Catalog } from './catalog/service.js'
import { db, pool } from './db/client.js'
import { env } from './env.js'
import { executeTool, ToolError } from './tools/execute.js'
import { generateToolDefinitions } from './tools/generate.js'

export const app = new Hono()

app.get('/health', (c) => c.json({ ok: true }))

// Item 1.8: tool definitions generated from the catalog at request time,
// not hand-written per entity type (rule 2, rule 3) — registering a new
// entity type (1.2) makes new tools appear here with no code change.
// Plain HTTP, not MCP: see plan/history.md's 2026-12-24 entry for why.
//
// No identity/auth system exists yet (flagged already in items 1.5 and
// 1.6's PRs), so the tenant is just a header for now.
function requireTenantId(c: Context): string {
  const tenantId = c.req.header('x-tenant-id')
  if (!tenantId) throw new ToolError('the "x-tenant-id" header is required')
  return tenantId
}

app.get('/tools', async (c) => {
  const tenantId = requireTenantId(c)
  const catalog = new Catalog(db, tenantId)
  const tools = await generateToolDefinitions(catalog)
  return c.json({ tools })
})

app.post('/tools/:name', async (c) => {
  const tenantId = requireTenantId(c)
  const catalog = new Catalog(db, tenantId)
  const input: unknown = await c.req.json().catch(() => ({}))

  try {
    const result = await executeTool(
      { db, pool, tenantId, catalog },
      c.req.param('name'),
      (input ?? {}) as Record<string, unknown>,
    )
    return c.json({ result })
  } catch (error) {
    if (error instanceof ToolError) return c.json({ error: error.message }, 400)
    throw error
  }
})

if (import.meta.url === `file://${process.argv[1]}`) {
  const { serve } = await import('@hono/node-server')
  serve({ fetch: app.fetch, port: env.PORT })
  console.log(`listening on :${env.PORT}`)
}
