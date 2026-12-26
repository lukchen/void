import { pathToFileURL } from 'node:url'
import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { actorId, AuthError, resolveActor, requireOwner, SESSION_COOKIE_NAME, type Actor } from './auth/actor.js'
import { clearLoginAttempts, isLoginRateLimited, recordFailedLogin } from './auth/rate-limit.js'
import { createApiTokenInput, loginInput } from './auth/schemas.js'
import { createSession, destroySession, SESSION_LIFETIME_MS, verifyLogin } from './auth/session-service.js'
import { createApiToken, listApiTokens, revokeApiToken } from './auth/token-service.js'
import { Catalog } from './catalog/service.js'
import { businesses, memberships } from './db/business-schema.js'
import { db, pool } from './db/client.js'
import { env } from './env.js'
import { executeTool, ToolError } from './tools/execute.js'
import { generateToolDefinitions } from './tools/generate.js'
import { BATCH_CREATE_TOOL_DEFINITION } from './tools/batch.js'
import { LIST_CHANGES_TOOL_DEFINITION } from './tools/changes.js'
import { INDEX_ENTITY_TOOL_DEFINITION, RESOLVE_ENTITY_TOOL_DEFINITION } from './tools/resolve.js'
import { Writer, WriterError } from './writer/service.js'
import { startBoss } from './jobs/boss.js'
import { registerTriggerWorker } from './jobs/triggers.js'

export const app = new Hono()

app.get('/health', (c) => c.json({ ok: true }))

// Item 3.9: every data endpoint goes through here now. A Bearer token
// wins outright when present (resolveActor checks it first, unconditio-
// nally); otherwise the session cookie is resolved and cross-checked
// against `memberships` for the business named in `x-tenant-id` — never
// trusted from the header alone.
async function requireActor(c: Context): Promise<Actor> {
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME)
  return resolveActor(
    db,
    { authorization: c.req.header('authorization'), tenantId: c.req.header('x-tenant-id') },
    sessionToken,
  )
}

function handleAuthError(c: Context, error: unknown) {
  if (error instanceof AuthError) return c.json({ error: error.message }, error.status)
  throw error
}

// Item 3.9: "email and password login... login attempts rate-limited".
// Same generic message on a bad email and a bad password — this can't be
// used to find out which emails are registered.
app.post('/auth/login', async (c) => {
  const parsed = loginInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid email or password' }, 400)
  const { email, password } = parsed.data

  if (isLoginRateLimited(email)) return c.json({ error: 'too many attempts, try again later' }, 429)

  const user = await verifyLogin(db, email, password)
  if (!user) {
    recordFailedLogin(email)
    return c.json({ error: 'invalid email or password' }, 401)
  }
  clearLoginAttempts(email)

  const token = await createSession(db, user.userId)
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(SESSION_LIFETIME_MS / 1000),
  })

  const rows = await db
    .select({ tenantId: memberships.tenantId, role: memberships.role, businessName: businesses.name })
    .from(memberships)
    .innerJoin(businesses, eq(memberships.tenantId, businesses.id))
    .where(eq(memberships.userId, user.userId))

  return c.json({ user: { email: user.email, name: user.name }, memberships: rows })
})

app.post('/auth/logout', async (c) => {
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME)
  if (sessionToken) await destroySession(db, sessionToken)
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' })
  return c.json({ ok: true })
})

// Item 3.9: owner-only — "created and revoked by an owner, shown once,
// stored hashed". Listing never returns the token value itself, only
// what resolveApiToken never shows a caller: id/name/created/revoked.
app.get('/tokens', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const rows = await listApiTokens(db, actor.tenantId)
  return c.json({
    tokens: rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt, revokedAt: r.revokedAt })),
  })
})

app.post('/tokens', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = createApiTokenInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)

  const created = await createApiToken(db, actor.tenantId, actor.userId, parsed.data.name)
  return c.json({ id: created.id, token: created.token })
})

app.post('/tokens/:id/revoke', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const revoked = await revokeApiToken(db, actor.tenantId, c.req.param('id'))
  if (!revoked) return c.json({ error: 'no such token' }, 404)
  return c.json({ ok: true })
})

// Item 3.9: a bare approve/reject pair, gated to a logged-in owner —
// "an API token can never approve, reject or undo" and "only owner can
// approve confirm-tier changes". The full pending queue (listing, bulk
// approve, undo, conflict handling) is item 3.13; this is only enough to
// make 3.9's own acceptance testable against a real endpoint.
app.post('/change-records/:id/approve', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  try {
    const record = await writer.approve(c.req.param('id'), actor.userId)
    return c.json({ result: record })
  } catch (error) {
    if (error instanceof WriterError) return c.json({ error: error.message }, 400)
    throw error
  }
})

app.post('/change-records/:id/reject', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  try {
    const record = await writer.reject(c.req.param('id'), actor.userId)
    return c.json({ result: record })
  } catch (error) {
    if (error instanceof WriterError) return c.json({ error: error.message }, 400)
    throw error
  }
})

// Item 1.8: tool definitions generated from the catalog at request time,
// not hand-written per entity type (rule 2, rule 3) — registering a new
// entity type (1.2) makes new tools appear here with no code change.
// Plain HTTP, not MCP: see plan/history.md's 2026-12-24 entry for why.
app.get('/tools', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const catalog = new Catalog(db, actor.tenantId)
  const tools = await generateToolDefinitions(catalog)
  // Items 3.2/3.3: fixed tools, not generated per entity type — listed
  // alongside the generated ones so they're discoverable the same way.
  return c.json({
    tools: [
      ...tools,
      BATCH_CREATE_TOOL_DEFINITION,
      RESOLVE_ENTITY_TOOL_DEFINITION,
      INDEX_ENTITY_TOOL_DEFINITION,
      LIST_CHANGES_TOOL_DEFINITION,
    ],
  })
})

app.post('/tools/:name', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const catalog = new Catalog(db, actor.tenantId)
  const input: unknown = await c.req.json().catch(() => ({}))

  try {
    const result = await executeTool(
      { db, pool, tenantId: actor.tenantId, catalog, actorId: actorId(actor) },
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
  serve({ fetch: app.fetch, port: env.PORT, hostname: env.HOST })
  console.log(`listening on ${env.HOST}:${env.PORT}`)

  // Item 2.8: scheduled/condition Triggers run via pg-boss, against the
  // same Postgres instance (no second datastore) — the stack's
  // "long-running container... scheduled triggers need a resident
  // process" is this process.
  const boss = await startBoss()
  await registerTriggerWorker(boss)
  console.log('trigger worker started')
}
