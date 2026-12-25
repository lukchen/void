import { pathToFileURL } from 'node:url'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { Catalog } from './catalog/service.js'
import { db, pool } from './db/client.js'
import { env } from './env.js'
import { executeTool, ToolError } from './tools/execute.js'
import { generateToolDefinitions } from './tools/generate.js'
import { BATCH_CREATE_TOOL_DEFINITION } from './tools/batch.js'
import { INDEX_ENTITY_TOOL_DEFINITION, RESOLVE_ENTITY_TOOL_DEFINITION } from './tools/resolve.js'
import { startBoss } from './jobs/boss.js'
import { registerTriggerWorker } from './jobs/triggers.js'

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
  // Items 3.2/3.3: fixed tools, not generated per entity type — listed
  // alongside the generated ones so they're discoverable the same way.
  return c.json({
    tools: [...tools, BATCH_CREATE_TOOL_DEFINITION, RESOLVE_ENTITY_TOOL_DEFINITION, INDEX_ENTITY_TOOL_DEFINITION],
  })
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

// `file://${process.argv[1]}` breaks on Windows (backslashes, no leading
// `/` before the drive letter) and never matches `import.meta.url` there,
// silently skipping `serve()` — pathToFileURL normalizes both the same way
// on every platform.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { serve } = await import('@hono/node-server')
  serve({ fetch: app.fetch, port: env.PORT })
  console.log(`listening on :${env.PORT}`)

  // Item 2.8: scheduled/condition Triggers run via pg-boss, against the
  // same Postgres instance (no second datastore) — the stack's
  // "long-running container... scheduled triggers need a resident
  // process" is this process.
  const boss = await startBoss()
  await registerTriggerWorker(boss)
  console.log('trigger worker started')
}
