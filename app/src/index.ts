import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { serveStatic } from '@hono/node-server/serve-static'
import { and, eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import {
  actorId,
  AuthError,
  resolveActor,
  resolveSessionOrLocalUser,
  requireOwner,
  SESSION_COOKIE_NAME,
  type Actor,
} from './auth/actor.js'
import { clearLoginAttempts, isLoginRateLimited, recordFailedLogin } from './auth/rate-limit.js'
import { createApiTokenInput, loginInput, setLocaleInput } from './auth/schemas.js'
import {
  createSession,
  destroySession,
  listMembershipsFor,
  SESSION_LIFETIME_MS,
  setUserLocale,
  verifyLogin,
} from './auth/session-service.js'
import { createApiToken, listApiTokens, revokeApiToken } from './auth/token-service.js'
import {
  addMember,
  BusinessError,
  createBusinessForOwner,
  getBusiness,
  listMembers,
  removeMember,
  syncCatalogDefaults,
  updateBusiness,
  updateMemberRole,
} from './business/service.js'
import { addMemberInput, createBusinessInput, updateBusinessInput, updateMemberRoleInput } from './business/schemas.js'
import { businesses } from './db/business-schema.js'
import { chooseLocalAiTenant, currentLocalAiBusiness } from './mcp/local-ai.js'
import { ClaudeDesktopConfigError, connectClaudeDesktop, disconnectClaudeDesktop } from './mcp/claude-desktop-config.js'
import type { MissingCostInput } from './blocks/missing.js'
import { calculateDishAllergens } from './blocks/allergens.js'
import { type DishChoice, dishChoicesInput } from './blocks/dish-choices.js'
import { listDishOptions } from './blocks/dish-options.js'
import { calculateDishPrice } from './blocks/pricing.js'
import { calculateDishCost, DishCostError } from './blocks/dish-cost.js'
import { SalesSummaryError } from './blocks/sales.js'
import { scaleToYield } from './blocks/yield-loss.js'
import { Catalog } from './catalog/service.js'
import { db, pool } from './db/client.js'
import { rawFiles, users } from './db/schema.js'
import { PackPriceError } from './blocks/pack-price.js'
import { env } from './env.js'
import { listEntityRows } from './entities/service.js'
import { runCalculationBlock, CalculationBlockError } from './features/calculation.js'
import {
  findDuplicateRawFile,
  getImportFileDetail,
  getImportFiles,
  UploadValidationError,
  validateUpload,
} from './import/service.js'
import { getDataSummary, getNeededAttention, getSystemStatus } from './overview/service.js'
import { getSlowRequests, recordSlowRequest, SLOW_REQUEST_THRESHOLD_MS, trackPoolQueriesForRequests, withQueryCounting } from './lib/request-perf.js'
import { Provenance } from './provenance/service.js'
import { listChangeRecords } from './tools/changes.js'
import { describeChanges } from './entities/describe.js'
import { coerceFieldTypes, executeTool, isPostgresError, omitBinaryFields, withRefNames, ToolError, toToolError } from './tools/execute.js'
import { generateToolDefinitions } from './tools/generate.js'
import { executeBatchUpdate } from './tools/batch-update.js'
import { executeBatchCreate } from './tools/batch.js'
import { FIXED_TOOL_DEFINITIONS } from './tools/fixed.js'
import { importRunRows, importRuns } from './db/import-schema.js'
import { Writer, WriterConflictError, WriterError } from './writer/service.js'
import { approveFirstPricesInput, bulkIdsInput, reviseInput } from './writer/schemas.js'
import { getNeedsYourOk } from './writer/decisions.js'
import { needsItsOwnConfirmation } from './blocks/price-in-force.js'
import { pendingPriceEffects } from './blocks/price-effects.js'
import { isFirstPrice, reviewFirstPrices } from './blocks/price-review.js'
import { startBoss } from './jobs/boss.js'
import { registerTriggerWorker } from './jobs/triggers.js'
import { getEventHub } from './events/hub.js'
import { startEventListener } from './events/listener.js'
import { isAllowedLocalRequest, isLocalMode } from './local-mode.js'
import { setupInput } from './setup/schemas.js'
import { getStartup, instanceInfo, setStartup, startupInput, startupPaths } from './setup/startup.js'
import { DatabaseBehindError, createDatabaseCheck } from './db/migration-state.js'
import { needsSetup, performSetup, SetupError } from './setup/service.js'

export const app = new Hono()

// Item 3.18: "without a login, any website open in the browser could call
// the local app... reject requests whose Host is not localhost/127.0.0.1
// or whose Origin is a different site." Registered before every route
// (including /health) so nothing in local mode is reachable from outside
// this one guard — local mode's whole point is that every other route
// below no longer requires a login to act on business data.
if (isLocalMode) {
  app.use('*', async (c, next) => {
    if (!isAllowedLocalRequest(c.req.header('host'), c.req.header('origin'))) {
      return c.json({ error: 'this request is not allowed in local mode' }, 403)
    }
    await next()
  })
}

// Item 3.52: times every request and counts the queries it made, so a
// slow one can be found later under Settings' developer details — never
// its path's query string, body, or which tenant, only the route and the
// numbers (src/lib/request-perf.ts has the full reasoning).
trackPoolQueriesForRequests(pool)
app.use('*', async (c, next) => {
  const start = performance.now()
  const { queryCount } = await withQueryCounting(() => next())
  const ms = performance.now() - start
  if (ms > SLOW_REQUEST_THRESHOLD_MS) {
    recordSlowRequest({ method: c.req.method, path: c.req.path, ms: Math.round(ms), queryCount, at: new Date().toISOString() })
  }
})

app.get('/health', (c) => c.json({ ok: true }))

// Item 3.46: lets scripts/launch.mjs and stop.mjs recognise the Void that is
// already running, and whether it still runs the code from before an update.
if (isLocalMode) app.get('/local/instance', (c) => c.json(instanceInfo()))

// Item 3.18: the frontend's first thing to ask, before it knows whether
// to render SetupPage (local mode, no business yet) or LoginPage (not
// local mode — unchanged from item 3.9/3.10).
app.get('/setup/status', async (c) => {
  return c.json({ localMode: isLocalMode, needsSetup: await needsSetup(db) })
})

// Item 3.18: "first run asks one question: the restaurant's name...
// two submissions at once must not create two businesses" — no session
// cookie to set here; local mode's whole point is that nothing in this
// app ever depends on one. `GET /auth/me` resolves the owner this just
// created automatically, the very next time the frontend asks.
app.post('/setup', async (c) => {
  const parsed = setupInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)

  try {
    await performSetup(db, parsed.data)
  } catch (error) {
    if (error instanceof SetupError) return c.json({ error: error.message }, error.status)
    throw error
  }

  return c.json({ ok: true })
})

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

  const rows = await listMembershipsFor(db, user.userId)
  return c.json({ user: { email: user.email, name: user.name, locale: user.locale }, memberships: rows })
})

app.post('/auth/logout', async (c) => {
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME)
  if (sessionToken) await destroySession(db, sessionToken)
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' })
  return c.json({ ok: true })
})

// Item 3.10: "survives a reload" needs a way to re-derive "who is signed
// in and what can they see" from the cookie alone, without asking for a
// business first — unlike every tool/data route, this one deliberately
// does not go through requireActor/resolveActor, since memberships are
// exactly what it's answering, not something it can already assume. Item
// 3.18: in local mode, a request with no cookie at all still resolves —
// to the one local owner — rather than 401ing; a 401 here now means
// "nothing to act as yet" (not local mode and no login, or local mode and
// no business has been set up yet).
app.get('/auth/me', async (c) => {
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME)
  const user = await resolveSessionOrLocalUser(db, sessionToken)
  if (!user) return c.json({ error: 'no session' }, 401)

  const rows = await listMembershipsFor(db, user.userId)
  return c.json({ user: { email: user.email, name: user.name, locale: user.locale }, memberships: rows })
})

// Item 3.10: "remembered per user" — a session-only preference with no
// tenant of its own (a user's language doesn't depend on which of their
// businesses they're currently looking at), so this also bypasses
// requireActor/resolveActor rather than asking for an "x-tenant-id" a
// locale change has no use for.
app.post('/me/locale', async (c) => {
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME)
  const user = await resolveSessionOrLocalUser(db, sessionToken)
  if (!user) return c.json({ error: 'no session' }, 401)

  const parsed = setLocaleInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)

  await setUserLocale(db, user.userId, parsed.data.locale)
  return c.json({ locale: parsed.data.locale })
})

// Item 3.11: "create... a business" — any already-logged-in user may
// create a new business and become its owner; this is who-you-are, not
// which-business-you're-in, so like /auth/me it bypasses
// requireActor/resolveActor entirely — there's no existing membership of
// the new business to check yet, and creating one requires none.
app.post('/businesses', async (c) => {
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME)
  const user = await resolveSessionOrLocalUser(db, sessionToken)
  if (!user) return c.json({ error: 'no session' }, 401)

  const parsed = createBusinessInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)

  const result = await createBusinessForOwner(db, user.userId, parsed.data)
  return c.json({ result })
})

// Item 3.11: the edit form's current values — owner-only, same scoping
// as the PATCH below.
app.get('/business', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const business = await getBusiness(db, actor.tenantId)
  return c.json({ result: business })
})

// Item 3.11: "edit a business: name, currency, timezone, default
// language" — scoped to the caller's current business via x-tenant-id,
// same as every other owner-only endpoint; there's no separate :id path
// param to guess another business's by.
app.patch('/business', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = updateBusinessInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)
  await updateBusiness(db, actor.tenantId, parsed.data)
  return c.json({ ok: true })
})

// Item 3.11: owner-only — "add and remove members and set their role".
// `business`, `user` and `membership` deliberately sit outside the
// Writer/catalog mechanism (writer/registry.ts) — access control, not
// business data the AI might propose — so these are hand-written
// endpoints, same shape as /tokens.
app.get('/members', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const rows = await listMembers(db, actor.tenantId)
  return c.json({ members: rows })
})

app.post('/members', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = addMemberInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)
  try {
    const member = await addMember(db, actor.tenantId, parsed.data)
    return c.json({ result: member })
  } catch (error) {
    if (error instanceof BusinessError) return c.json({ error: error.message }, 400)
    throw error
  }
})

// "the last owner cannot be removed" — updateMemberRole/removeMember
// both enforce this themselves (business/service.ts), so a 400 here is
// the guard tripping, not a generic failure.
app.patch('/members/:userId', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = updateMemberRoleInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)
  try {
    await updateMemberRole(db, actor.tenantId, c.req.param('userId'), parsed.data.role)
    return c.json({ ok: true })
  } catch (error) {
    if (error instanceof BusinessError) return c.json({ error: error.message }, 400)
    throw error
  }
})

app.delete('/members/:userId', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  try {
    await removeMember(db, actor.tenantId, c.req.param('userId'))
    return c.json({ ok: true })
  } catch (error) {
    if (error instanceof BusinessError) return c.json({ error: error.message }, 400)
    throw error
  }
})

// Item 3.9: owner-only — "created and revoked by an owner, shown once,
// stored hashed". Listing never returns the token value itself, only
// what resolveApiToken never shows a caller: id/name/created/revoked,
// plus (item 3.11) when it was last actually used.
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
    tokens: rows.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.createdAt,
      revokedAt: r.revokedAt,
      lastUsedAt: r.lastUsedAt,
    })),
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

// Item 3.19: the one-click replacement for copying the mcpServers JSON by
// hand — owner-only and local-mode-only, since outside local mode a
// token still has to go in the entry (the existing copy/paste flow,
// moved under "Advanced"). "no-op if the existing file cannot be parsed"
// surfaces as a 400 here, not a 500 — an expected, recoverable outcome.
app.post('/settings/local-ai/connect', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  if (!isLocalMode) return c.json({ error: 'Connect Claude Desktop is only available in local mode.' }, 403)
  try {
    const result = await connectClaudeDesktop()
    // Connecting from a business's own Settings page means that business.
    await chooseLocalAiTenant(db, actor.userId, actor.tenantId)
    return c.json({ ok: true, configPath: result.configPath })
  } catch (error) {
    if (error instanceof ClaudeDesktopConfigError) return c.json({ error: error.message }, 400)
    throw error
  }
})

app.post('/settings/local-ai/disconnect', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  if (!isLocalMode) return c.json({ error: 'Connect Claude Desktop is only available in local mode.' }, 403)
  try {
    const result = await disconnectClaudeDesktop()
    return c.json({ ok: true, configPath: result.configPath })
  } catch (error) {
    if (error instanceof ClaudeDesktopConfigError) return c.json({ error: error.message }, 400)
    throw error
  }
})

// Item 3.30: "switch business in Settings" — with several businesses, which
// one the local AI acts on. It takes effect on the AI's next call.
app.post('/settings/local-ai/use-this-business', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  if (!isLocalMode) return c.json({ error: 'Choosing a business for the local AI is only available in local mode.' }, 403)
  await chooseLocalAiTenant(db, actor.userId, actor.tenantId)
  return c.json({ ok: true })
})

// "show which one the AI is connected to" (there is exactly one business
// per local-mode connection, this business) and "shows 'connected' once
// the AI has called in" — stdio.ts itself sets localAiLastConnectedAt
// once a real MCP client completes the handshake.
app.get('/settings/local-ai/status', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const [business] = await db
    .select({ localAiLastConnectedAt: businesses.localAiLastConnectedAt })
    .from(businesses)
    .where(eq(businesses.id, actor.tenantId))
    .limit(1)
  const aiBusiness = isLocalMode ? await currentLocalAiBusiness(db) : null
  return c.json({
    connected: Boolean(business?.localAiLastConnectedAt),
    lastConnectedAt: business?.localAiLastConnectedAt ?? null,
    // The business the local AI acts on right now; null when several exist
    // and none has been chosen.
    aiBusiness,
  })
})

// Item 3.46: how Void starts on this computer. Owner-only and local-mode-
// only; `available` is false where there is no Windows desktop to put a
// shortcut on, and the page then shows nothing at all.
async function requireLocalOwner(c: Context): Promise<Response | null> {
  try {
    requireOwner(await requireActor(c))
  } catch (error) {
    return handleAuthError(c, error)
  }
  return isLocalMode ? null : c.json({ error: 'This is only available in local mode.' }, 403)
}

app.get('/settings/startup', async (c) => {
  const refused = await requireLocalOwner(c)
  if (refused) return refused
  const canStop = instanceInfo().managed
  if (process.platform !== 'win32') return c.json({ available: false, canStop, desktopShortcut: false, startWithWindows: false, answered: true })
  return c.json({ available: true, canStop, ...(await getStartup(await startupPaths())) })
})

app.post('/settings/startup', async (c) => {
  const refused = await requireLocalOwner(c)
  if (refused) return refused
  const parsed = startupInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)
  if (process.platform !== 'win32') return c.json({ error: 'This is only available on Windows.' }, 400)
  await setStartup(await startupPaths(), parsed.data)
  return c.json({ ok: true })
})

// Only a Void started out of sight needs this: under `npm run dev` there is
// a window to close, and exiting here would not stop the watcher anyway.
app.post('/settings/stop', async (c) => {
  const refused = await requireLocalOwner(c)
  if (refused) return refused
  if (!instanceInfo().managed) return c.json({ error: 'Close the window Void is running in instead.' }, 400)
  setTimeout(() => process.exit(0), 300)
  return c.json({ ok: true })
})

// Item 3.9/3.13: approve/reject/undo, each gated to a logged-in owner —
// "an API token can never approve, reject or undo" and "only owner can
// approve confirm-tier changes". A WriterConflictError (the row moved on
// since this change was proposed/applied) is a 409, distinct from a
// plain WriterError's 400 (bad input/state) — the frontend tells the two
// apart (retry after reloading vs. just a bad request).
function handleWriterError(c: Context, error: unknown) {
  if (error instanceof WriterConflictError) return c.json({ error: error.message }, 409)
  if (error instanceof WriterError) return c.json({ error: error.message }, 400)
  // Item 3.28: the row itself can be what's wrong (it points at something
  // since removed, say) — that's the reviewer's to read, not a 500.
  if (isPostgresError(error)) return c.json({ error: toToolError(error).message }, 400)
  throw error
}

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
    return handleWriterError(c, error)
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
    return handleWriterError(c, error)
  }
})

app.post('/change-records/:id/undo', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  try {
    const record = await writer.undo(c.req.param('id'), actor.userId)
    return c.json({ result: record })
  } catch (error) {
    return handleWriterError(c, error)
  }
})

interface BulkDecisionResult {
  id: string
  status: 'ok' | 'error'
  record?: unknown
  error?: string
}

// Item 3.13: "approve and reject... several selected together" — each id
// is decided independently (one failing, e.g. a conflict, doesn't block
// the rest), reported per id rather than as one all-or-nothing call.
app.post('/change-records/bulk-approve', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = bulkIdsInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)

  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  const now = new Date()
  const results = await decideEach(parsed.data.ids, (id) =>
    // Rule 8: "changing a price, changing allergens... always requires
    // explicit human confirmation" — never as part of a bulk selection.
    // Checked with the change locked: of two first prices for one
    // ingredient, the second finds the first in force.
    writer.approve(
      id,
      actor.userId,
      async (tx, pending) => {
        if (await needsItsOwnConfirmation(tx, actor.tenantId, pending, { lock: true })) {
          throw new WriterError('this change must be approved individually, not as part of a bulk selection')
        }
      },
      now,
    ),
  )
  return c.json({ results })
})

// Each id is decided on its own. Item 3.32: a row and the row it refers
// to can go together, in whichever order they were given — one that failed
// for that reason is tried again once others have gone through.
async function decideEach(ids: string[], decide: (id: string) => Promise<unknown>): Promise<BulkDecisionResult[]> {
  const results: BulkDecisionResult[] = []
  let queue = ids
  while (queue.length > 0) {
    const waiting: BulkDecisionResult[] = []
    const decidedBefore = results.length
    for (const id of queue) {
      try {
        results.push({ id, status: 'ok', record: await decide(id) })
      } catch (error) {
        // Item 3.28: whatever went wrong belongs to this one record — the
        // others in the request are still decided.
        const refersToMissingRow = isPostgresError(error) && error.code === '23503'
        const failed: BulkDecisionResult = { id, status: 'error', error: toToolError(error).message }
        if (refersToMissingRow) waiting.push(failed)
        else results.push(failed)
      }
    }
    const progressed = results.slice(decidedBefore).some((result) => result.status === 'ok')
    if (!progressed) results.push(...waiting)
    queue = progressed ? waiting.map((result) => result.id) : []
  }
  // Answered in the order asked.
  const position = new Map(ids.map((id, i) => [id, i]))
  results.sort((a, b) => position.get(a.id)! - position.get(b.id)!)
  return results
}

// Item 3.42: what waits for the owner, as decisions (writer/decisions.ts).
app.get('/change-records/decisions', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  return c.json({ result: await getNeedsYourOk(db, actor.tenantId, new Catalog(db, actor.tenantId)) })
})

app.get('/change-records/price-effects', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  return c.json({ result: await pendingPriceEffects(db, actor.tenantId) })
})

// Item 3.42: the owner corrects a number before confirming it.
app.post('/change-records/:id/revise', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = reviseInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input: values, each a plain decimal like "3.46"' }, 400)
  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  try {
    const [person] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, actor.userId))
    const record = await writer.revise(c.req.param('id'), parsed.data, actor.userId, person?.name || person?.email || actor.userId)
    return c.json({ result: record })
  } catch (error) {
    if (error instanceof PackPriceError) return c.json({ error: error.message }, 400)
    return handleWriterError(c, error)
  }
})

// Item 3.42: undo a decision. Each change waits to be confirmed again.
app.post('/change-records/put-back', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = bulkIdsInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)
  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  // What refers to another change of the same step goes first: taking a
  // row out takes out the rows that refer to it, before they are recorded.
  const records = (await Promise.all(parsed.data.ids.map((id) => writer.get(id)))).filter((record) => record !== null)
  const rowOf = new Map(records.map((record) => [record.rowId, record.id]))
  const ordered: string[] = []
  const visit = (id: string, seen: Set<string>) => {
    if (ordered.includes(id) || seen.has(id)) return
    seen.add(id)
    for (const other of records) {
      if (other.id !== id && Object.values(other.patch as Record<string, unknown>).some((value) => typeof value === 'string' && rowOf.get(value) === id)) visit(other.id, seen)
    }
    ordered.push(id)
  }
  for (const id of parsed.data.ids) visit(id, new Set())
  const results = await decideEach(ordered, (id) => writer.putBack(id, actor.userId))
  const position = new Map(parsed.data.ids.map((id, i) => [id, i]))
  return c.json({ results: results.sort((x, y) => position.get(x.id)! - position.get(y.id)!) })
})

// Item 3.33: every pending first price as one dish x channel table.
app.get('/change-records/first-prices', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  return c.json({ result: await reviewFirstPrices(db, actor.tenantId) })
})

app.post('/change-records/bulk-approve-first-prices', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = approveFirstPricesInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input: ids, and confirmed: true' }, 400)

  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  const results: BulkDecisionResult[] = []
  const now = new Date()
  for (const id of parsed.data.ids) {
    try {
      const record = await writer.approve(
        id,
        actor.userId,
        async (tx, pending) => {
          if (!(await isFirstPrice(tx, actor.tenantId, pending))) {
            throw new WriterError('this changes a price that is already in force, so it must be approved individually')
          }
        },
        now,
      )
      results.push({ id, status: 'ok', record })
    } catch (error) {
      results.push({ id, status: 'error', error: toToolError(error).message })
    }
  }
  return c.json({ results })
})

app.post('/change-records/bulk-reject', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
    requireOwner(actor)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = bulkIdsInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)

  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  const results: BulkDecisionResult[] = []
  const now = new Date()
  for (const id of parsed.data.ids) {
    try {
      const record = await writer.reject(id, actor.userId, now)
      results.push({ id, status: 'ok', record })
    } catch (error) {
      // Item 3.28: whatever went wrong belongs to this one record — the
      // others in the request are still decided.
      results.push({ id, status: 'error', error: toToolError(error).message })
    }
  }
  return c.json({ results })
})

// The Pending page's list (item 3.39): the changes, and a name for every
// id on them. A file's bytes stay out of it.
app.get('/change-records', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const catalog = new Catalog(db, actor.tenantId)
  try {
    const { records, labels } = await listChangeRecords({ db, tenantId: actor.tenantId, catalog }, { status: c.req.query('status'), limit: 200 })
    const changes = records.map(({ patch, ...record }) => ({
      ...record,
      patch: record.entityTypeKey === 'raw_file' ? { ...(patch as Record<string, unknown>), content: null } : patch,
    }))
    return c.json({ result: { changes, labels: Object.fromEntries(labels) } })
  } catch (error) {
    if (error instanceof ToolError) return c.json({ error: error.message }, 400)
    throw error
  }
})

// Item 3.13: "history per record and overall" — read-only, any signed-in
// member (not owner-gated like deciding one is) can see what happened to
// a row over time.
app.get('/change-records/history', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const entityTypeKey = c.req.query('entity_type_key')
  const rowId = c.req.query('row_id')
  if (!entityTypeKey || !rowId) {
    return c.json({ error: '"entity_type_key" and "row_id" query params are required' }, 400)
  }
  const writer = new Writer(db, actor.tenantId, new Catalog(db, actor.tenantId))
  const records = await writer.history(entityTypeKey, rowId)
  const labels = await describeChanges(db, actor.tenantId, new Catalog(db, actor.tenantId), records)
  return c.json({ result: records, labels: Object.fromEntries(labels) })
})

// Item 3.14: "lists and forms are generated from the catalog, so a newly
// registered entity type gets a usable page with no code change" (rules
// 3, 10) — this is the one read the generic frontend table/form needs to
// know what fields exist and how to render/validate them; it's the same
// shape `Catalog.getEntityType` already returns, just listed for every
// entity type the tenant has instead of one at a time.
app.get('/catalog/entity-types', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const catalog = new Catalog(db, actor.tenantId)
  const keys = await catalog.listEntityTypes()
  const entityTypes = await Promise.all(keys.map((key) => catalog.getEntityType(key)))
  return c.json({ result: entityTypes.filter((e): e is NonNullable<typeof e> => e !== null) })
})

const listEntitiesQuery = z.object({
  q: z.string().optional(),
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  sort: z.string().optional(),
  order: z.enum(['asc', 'desc']).optional(),
})
const LIST_ENTITIES_RESERVED_PARAMS = new Set(['q', 'limit', 'offset', 'sort', 'order'])

// Item 3.14: "search_* tools only match exact values and stop at 100 rows
// with no indication. The list endpoint needs partial matching in both
// languages and real pagination" — this is that list endpoint, a
// human-facing counterpart to search_<entity> (which keeps its existing
// exact-match/100-cap contract; see entities/service.ts). Any query
// param other than q/limit/offset/sort/order is an exact-match filter on
// that catalog field — e.g. `?recipe_id=...` for a recipe's lines,
// `?ingredient_id=...` for an ingredient's quotes.
app.get('/entities/:entityTypeKey', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const entityTypeKey = c.req.param('entityTypeKey')
  const catalog = new Catalog(db, actor.tenantId)
  const entityType = await catalog.getEntityType(entityTypeKey)
  if (!entityType) return c.json({ error: `no entity type "${entityTypeKey}"` }, 404)

  const rawQuery = c.req.query()
  const parsed = listEntitiesQuery.safeParse(rawQuery)
  if (!parsed.success) return c.json({ error: 'invalid query parameters' }, 400)
  const { q, limit, offset, sort, order } = parsed.data

  const fieldKeys = new Set(entityType.fields.map((f) => f.key))
  const filters: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(rawQuery)) {
    if (LIST_ENTITIES_RESERVED_PARAMS.has(key)) continue
    if (!fieldKeys.has(key)) return c.json({ error: `"${key}" is not a field of "${entityTypeKey}"` }, 400)
    // `?category_id=` finds the rows without one.
    filters[key] = value === '' ? null : value
  }

  try {
    const { rows, total } = await listEntityRows(db, actor.tenantId, entityType, {
      filters: coerceFieldTypes(entityType.fields, filters),
      query: q,
      limit,
      offset,
      sortKey: sort,
      sortDir: order,
    })
    // Item 3.21: same reasoning as the AI's search_<entity> tool
    // (tools/execute.ts) — a binary field never belongs in a list result,
    // only in reading one specific row.
    const visible = rows.map((row) => omitBinaryFields(entityType.fields, row as Record<string, unknown>))
    return c.json({ result: await withRefNames({ db, tenantId: actor.tenantId }, entityType, visible), total })
  } catch (error) {
    if (error instanceof Error) return c.json({ error: error.message }, 400)
    throw error
  }
})

// Item 3.14: the Recipe page's "scale-to-quantity control" — reuses 2.3's
// scaleToYield directly rather than a View (Views only ever carry one
// scalar calculation result per row, not an array of lines).
app.get('/recipes/:id/scale', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const quantity = c.req.query('quantity')
  const unit = c.req.query('unit')
  if (!quantity || !unit) return c.json({ error: '"quantity" and "unit" query params are required' }, 400)
  try {
    // Lines without an amount cannot be scaled; they are listed, not dropped.
    const missing: MissingCostInput[] = []
    const lines = await scaleToYield(db, actor.tenantId, c.req.param('id'), quantity, unit, (issue) => missing.push(issue))
    return c.json({ result: lines, missing })
  } catch (error) {
    if (error instanceof Error) return c.json({ error: error.message }, 400)
    throw error
  }
})

// What a dish costs, sells at, contains and offers — one route each, all
// for the choice in `?choices=` (a JSON list, blocks/dish-choices.ts) or,
// without it, the default one (item 3.37).
const placeInput = z.object({ channel_id: z.string().uuid().optional(), store_id: z.string().uuid().optional() })

function dishRoute(path: string, answer: (c: Context, tenantId: string, dishId: string, choices: DishChoice[] | undefined) => Promise<unknown>) {
  app.get(`/dishes/:id/${path}`, async (c) => {
    let actor: Actor
    try {
      actor = await requireActor(c)
    } catch (error) {
      return handleAuthError(c, error)
    }
    const id = c.req.param('id') ?? ''
    if (!z.string().uuid().safeParse(id).success) return c.json({ error: 'no such dish' }, 404)
    try {
      const given = c.req.query('choices')
      const choices = given ? dishChoicesInput.parse(JSON.parse(given)) : undefined
      return c.json({ result: await answer(c, actor.tenantId, id, choices) })
    } catch (error) {
      if (error instanceof DishCostError) return c.json({ error: error.message }, 404)
      if (error instanceof z.ZodError || error instanceof SyntaxError) return c.json({ error: 'invalid input' }, 400)
      if (error instanceof Error) return c.json({ error: error.message }, 400)
      throw error
    }
  })
}

const placeOf = (c: Context) => {
  const place = placeInput.parse({ channel_id: c.req.query('channel_id'), store_id: c.req.query('store_id') })
  return { channelId: place.channel_id, storeId: place.store_id }
}

// Item 3.14: the Dish page's "current cost broken down line by line"
// (2.4) — same reasoning as /recipes/:id/scale, a View can't carry this
// shape. With no quantity/unit it is the cost of one sale of the dish
// (item 3.29, blocks/dish-cost.ts), never the whole batch. A cost with
// something missing is a normal answer marked incomplete (item 3.34).
dishRoute('cost', (c, tenantId, id, choices) => calculateDishCost(db, tenantId, id, { quantity: c.req.query('quantity'), unit: c.req.query('unit'), choices }))
dishRoute('allergens', (_c, tenantId, id, choices) => calculateDishAllergens(db, tenantId, id, choices))
dishRoute('price', (c, tenantId, id, choices) => calculateDishPrice(db, tenantId, id, { ...placeOf(c), choices }))
dishRoute('options', (c, tenantId, id) => listDishOptions(db, tenantId, id, placeOf(c)))

// Item 3.14: "every value links to its source" — the provenance side of
// that. Raw file bytes are never inlined into this JSON response (they
// can be large, and aren't JSON-safe as a Buffer) — /provenance/:id/file
// serves those separately.
app.get('/provenance/:id', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  try {
    const resolved = await new Provenance(db, actor.tenantId).resolve(c.req.param('id'))
    const { rawFile, ...rest } = resolved
    return c.json({
      result: {
        ...rest,
        rawFile: rawFile ? { id: rawFile.id, kind: rawFile.kind, originalName: rawFile.originalName, mimeType: rawFile.mimeType, url: rawFile.url, receivedAt: rawFile.receivedAt } : undefined,
      },
    })
  } catch (error) {
    if (error instanceof Error) return c.json({ error: error.message }, 404)
    throw error
  }
})

app.get('/provenance/:id/file', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  let resolved: Awaited<ReturnType<Provenance['resolve']>>
  try {
    resolved = await new Provenance(db, actor.tenantId).resolve(c.req.param('id'))
  } catch (error) {
    if (error instanceof Error) return c.json({ error: error.message }, 404)
    throw error
  }
  if (!resolved.rawFile?.content) return c.json({ error: 'this provenance has no stored file' }, 404)
  c.header('content-type', resolved.rawFile.mimeType)
  c.header('content-disposition', `inline; filename="${encodeURIComponent(resolved.rawFile.originalName)}"`)
  return c.body(new Uint8Array(resolved.rawFile.content))
})

// Item 3.15's Overview page. Several small endpoints rather than one
// monolithic one (same shape as 3.14's catalog/entities/scale/cost
// endpoints): each section has its own live-update triggers and its own
// react-query cache key, so a change elsewhere on the page shouldn't
// force every section to refetch.
app.get('/overview/needed-attention', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const storeId = c.req.query('store') || undefined
  const result = await getNeededAttention(db, actor.tenantId, storeId)
  return c.json({ result })
})

app.get('/overview/data-summary', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const result = await getDataSummary(db, actor.tenantId)
  return c.json({ result })
})

// "Recent activity" (plan/backlog.md 3.15) deliberately has no endpoint
// of its own here — the existing `list_changes` tool (item 3.17,
// `src/tools/changes.ts`) already returns change records newest-first
// with no filters, which is exactly this section's data; the frontend
// calls it via the existing `/tools/list_changes` route and the client's
// `listChanges()` rather than a second near-identical query.

app.get('/overview/system-status', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const result = await getSystemStatus(db, actor.tenantId)
  return c.json({ result })
})

// Item 3.52: process-wide, like the status booleans above it — the same
// server serves every tenant a hosted instance has, so this is not
// scoped to one, only gated behind the same login as the rest of this
// page.
app.get('/overview/slow-requests', async (c) => {
  try {
    await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  return c.json({ result: getSlowRequests() })
})

const overviewSalesQuery = z.object({
  store: z.string().uuid().optional(),
  range: z.enum(['today', '7d', '30d', 'custom']),
  start: z.string().optional(),
  end: z.string().optional(),
})

app.get('/overview/sales', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = overviewSalesQuery.safeParse(c.req.query())
  if (!parsed.success) return c.json({ error: 'invalid query parameters' }, 400)
  const { store, range, start, end } = parsed.data
  if (range === 'custom' && (!start || !end)) {
    return c.json({ error: '"start" and "end" are required when range is "custom"' }, 400)
  }
  try {
    const result = await runCalculationBlock(db, actor.tenantId, 'sales_summary', { storeId: store, range, start, end })
    return c.json({ result })
  } catch (error) {
    if (error instanceof SalesSummaryError || error instanceof CalculationBlockError) return c.json({ error: error.message }, 400)
    if (error instanceof Error) return c.json({ error: error.message }, 400)
    throw error
  }
})

// Item 3.16's Import page.
app.get('/import/files', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const result = await getImportFiles(db, actor.tenantId)
  return c.json({ result })
})

// Mirrors `GET /provenance/:id/file` but keyed by raw_file id directly —
// the Import page has a raw_file id straight off its own file list, not
// a provenance id (a brand-new "waiting" upload has no provenance row at
// all yet).
app.get('/import/files/:id/content', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const [file] = await db
    .select()
    .from(rawFiles)
    .where(and(eq(rawFiles.tenantId, actor.tenantId), eq(rawFiles.id, c.req.param('id'))))
    .limit(1)
  if (!file?.content) return c.json({ error: 'file not found' }, 404)
  c.header('content-type', file.mimeType)
  c.header('content-disposition', `inline; filename="${encodeURIComponent(file.originalName)}"`)
  return c.body(new Uint8Array(file.content))
})

app.get('/import/files/:id', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const result = await getImportFileDetail(db, actor.tenantId, c.req.param('id'))
  if (!result) return c.json({ error: 'file not found' }, 404)
  return c.json({ result })
})

const uploadInput = z.object({
  kind: z.string().min(1),
  original_name: z.string().min(1),
  mime_type: z.string().min(1),
  content: z.string().min(1),
  force: z.boolean().optional(),
})

// Deliberately a thin wrapper around the same `create_raw_file` tool the
// AI itself uses (rule 10) — duplicate/size/type checks are a UI
// guardrail for this upload button specifically (see
// import/service.ts's own comment), not a change to what the generic
// tool accepts.
app.post('/import/upload', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = uploadInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid upload' }, 400)
  const { kind, original_name: originalName, mime_type: mimeType, content, force } = parsed.data

  let buffer: Buffer
  try {
    buffer = Buffer.from(content, 'base64')
  } catch {
    return c.json({ error: '"content" is not valid base64' }, 400)
  }
  try {
    validateUpload(mimeType, buffer.length)
  } catch (error) {
    if (error instanceof UploadValidationError) return c.json({ error: error.message }, 400)
    throw error
  }

  const contentHash = createHash('sha256').update(buffer).digest('hex')
  if (!force) {
    const duplicate = await findDuplicateRawFile(db, actor.tenantId, contentHash)
    if (duplicate) return c.json({ error: 'duplicate', duplicate }, 409)
  }

  const catalog = new Catalog(db, actor.tenantId)
  try {
    const result = await executeTool(
      { db, pool, tenantId: actor.tenantId, catalog, actorId: actorId(actor) },
      'create_raw_file',
      { kind, original_name: originalName, mime_type: mimeType, content, content_hash: contentHash },
    )
    return c.json({ result })
  } catch (error) {
    if (error instanceof ToolError) return c.json({ error: error.message }, 400)
    throw error
  }
})

const retryRowInput = z.object({ import_run_row_id: z.string().uuid() })

// Resubmits one failed row's originally-stored data through batch_create
// again (a new import_run, not a mutation of the failed one — rule 9's
// "every write is reversible" spirit extends to "every attempt stays on
// the record", not just approved writes).
app.post('/import/files/:id/retry-row', async (c) => {
  let actor: Actor
  try {
    actor = await requireActor(c)
  } catch (error) {
    return handleAuthError(c, error)
  }
  const parsed = retryRowInput.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return c.json({ error: 'invalid input' }, 400)

  const [row] = await db
    .select({
      status: importRunRows.status,
      rowData: importRunRows.rowData,
      entityTypeKey: importRuns.entityTypeKey,
      operation: importRuns.operation,
      rawFileId: importRuns.rawFileId,
    })
    .from(importRunRows)
    .innerJoin(importRuns, eq(importRunRows.importRunId, importRuns.id))
    .where(and(eq(importRunRows.tenantId, actor.tenantId), eq(importRunRows.id, parsed.data.import_run_row_id)))
    .limit(1)
  if (!row) return c.json({ error: 'import row not found' }, 404)
  if (row.status !== 'error') return c.json({ error: 'only a failed row can be retried' }, 400)
  if (row.rawFileId !== c.req.param('id')) return c.json({ error: 'import row does not belong to this file' }, 400)

  const catalog = new Catalog(db, actor.tenantId)
  try {
    const result = await (row.operation === 'update' ? executeBatchUpdate : executeBatchCreate)(
      { db, pool, tenantId: actor.tenantId, catalog, actorId: actorId(actor) },
      { entity_type_key: row.entityTypeKey, raw_file_id: row.rawFileId, rows: [row.rowData as Record<string, unknown>] },
    )
    return c.json({ result })
  } catch (error) {
    if (error instanceof ToolError) return c.json({ error: error.message }, 400)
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
  return c.json({ tools: [...tools, ...FIXED_TOOL_DEFINITIONS] })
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

// Item 3.12: one process-wide ChangeListener, started on the first SSE
// connection rather than at import time — most test files import `app`
// without ever touching `/events`, and shouldn't each open a LISTEN
// connection as a side effect of that import.
let eventListenerPromise: ReturnType<typeof startEventListener> | null = null
function ensureEventListener() {
  if (!eventListenerPromise) eventListenerPromise = startEventListener()
  return eventListenerPromise
}

// Item 3.12: "whoever makes a change... open pages reflect it by
// themselves" over Server-Sent Events. `EventSource` (the browser API
// this feeds) can't set an `Authorization` header or `x-tenant-id` — the
// usual requireActor/resolveActor pair doesn't apply here, so this reads
// the session cookie directly and takes the tenant from a query param,
// checked against the same `memberships` table requireActor would check.
app.get('/events', async (c) => {
  const sessionToken = getCookie(c, SESSION_COOKIE_NAME)
  const user = await resolveSessionOrLocalUser(db, sessionToken)
  if (!user) return c.json({ error: 'no session' }, 401)

  const tenantId = c.req.query('tenantId')
  if (!tenantId) return c.json({ error: '"tenantId" query param is required' }, 400)

  const memberships = await listMembershipsFor(db, user.userId)
  if (!memberships.some((m) => m.tenantId === tenantId)) {
    return c.json({ error: 'not a member of this business' }, 403)
  }

  const listener = await ensureEventListener()
  const hub = getEventHub(listener)

  return streamSSE(c, async (stream) => {
    const unsubscribe = hub.subscribe(tenantId, (eventName, data) =>
      stream.writeSSE({ event: eventName, data: JSON.stringify(data) }),
    )
    stream.onAbort(() => unsubscribe())

    // A periodic comment keeps intermediary proxies (and the Vite dev
    // proxy) from treating this as an idle connection and closing it;
    // `stream.aborted` becomes true the moment the browser disconnects,
    // ending this loop and running the onAbort unsubscribe above.
    while (!stream.aborted) {
      await stream.sleep(15000)
      if (!stream.aborted) await stream.writeSSE({ event: 'ping', data: '' })
    }
  })
})

// Item 3.10: "served by the same Hono process in production" — the web
// app is built separately (`npm run build`) into `web/dist`; registered
// after every API route above, so nothing here can shadow them. Absent
// in dev (the Vite dev server handles the browser directly) and in tests
// (no build has run), so this is skipped rather than logging a missing-
// directory warning on every test run.
const webDist = './web/dist'
if (existsSync(webDist)) {
  app.use('/*', serveStatic({ root: webDist }))
  // SPA fallback: a reload on a client-side route like /pending has no
  // matching static file, but should still get the app shell, not a 404.
  app.get('*', serveStatic({ root: webDist, path: 'index.html' }))
}

// `file://${process.argv[1]}` breaks on Windows (backslashes, no leading
// `/` before the drive letter) and never matches `import.meta.url` there,
// silently skipping `serve()` — pathToFileURL normalizes both the same way
// on every platform.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Item 3.46: a dropped idle connection (Postgres restarted, the computer
  // woke up) must not end a server nobody has a window for.
  pool.on('error', (error) => console.error('database connection lost:', error.message))

  try {
    await createDatabaseCheck(pool)()
  } catch (error) {
    if (!(error instanceof DatabaseBehindError)) throw error
    console.error(error.message)
    process.exit(1)
  }

  // Keeps every existing business's catalog rows in sync with the
  // kernel's current default definitions (see syncCatalogDefaults) —
  // before serving traffic, so the AI/UI never read a stale field type
  // from a tenant created under an older version of this code.
  await syncCatalogDefaults(db)
  console.log('catalog defaults synced')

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

  // Item 3.12: started at boot rather than waiting for the first `GET
  // /events` connection, so the LISTEN connection is already live (and
  // its own reconnect loop already running) before any browser asks.
  await ensureEventListener()
  console.log('event listener started')
}
