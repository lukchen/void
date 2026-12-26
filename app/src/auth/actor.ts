import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isLocalMode } from '../local-mode.js'
import { memberships } from '../db/business-schema.js'
import { resolveApiToken } from './token-service.js'
import { resolveLocalModeUser } from './local-owner.js'
import { resolveSession, type LoggedInUser } from './session-service.js'

type Database = NodePgDatabase<Record<string, unknown>>

export const SESSION_COOKIE_NAME = 'void_session'

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly status: 401 | 403,
  ) {
    super(message)
    this.name = 'AuthError'
  }
}

// Item 3.9: everything that can call a tool or touch business data is one
// of these two. A token never carries a role — "an API token can never
// approve, reject or undo" is enforced by `kind` alone (requireOwner
// below only ever passes for 'session'), not by giving tokens a role and
// checking it.
export type Actor =
  | { kind: 'token'; tenantId: string; tokenId: string }
  | { kind: 'session'; tenantId: string; userId: string; role: 'owner' | 'staff' }

function parseBearerToken(header: string): string | null {
  const match = /^Bearer\s+(.+)$/.exec(header)
  return match ? match[1]!.trim() : null
}

// Item 3.18: "no login in local mode" — the one place this fallback is
// defined, used by resolveActor below and by index.ts's own handful of
// cookie-only routes (/auth/me, /me/locale, /businesses) that never went
// through resolveActor at all (item 3.10/3.11's own reasoning: those
// three are "who you are", not "which business", so they have no
// `x-tenant-id` to check a membership against). A session cookie still
// wins when one resolves; its absence falls through to the one local
// owner, but only in local mode — outside it, no cookie simply means no
// user, exactly as before.
export async function resolveSessionOrLocalUser(db: Database, sessionToken: string | undefined): Promise<LoggedInUser | null> {
  const user = sessionToken ? await resolveSession(db, sessionToken) : null
  if (user) return user
  return isLocalMode ? resolveLocalModeUser(db) : null
}

// Item 3.9: "when both a token and a session cookie are present the
// token wins, so an AI working from the owner's logged-in browser is
// still recorded, and restricted, as the AI" — hence the Authorization
// header is checked first, unconditionally, before the cookie is even
// read.
export async function resolveActor(
  db: Database,
  headers: { authorization?: string; tenantId?: string },
  sessionToken: string | undefined,
): Promise<Actor> {
  if (headers.authorization) {
    const token = parseBearerToken(headers.authorization)
    if (!token) throw new AuthError('malformed Authorization header', 401)
    const resolved = await resolveApiToken(db, token)
    if (!resolved) throw new AuthError('invalid or revoked API token', 401)
    return { kind: 'token', tenantId: resolved.tenantId, tokenId: resolved.tokenId }
  }

  const user = await resolveSessionOrLocalUser(db, sessionToken)
  if (!user) throw new AuthError('no session or token', 401)

  // Item 3.9: "the business comes from the session and a membership
  // check, never from a client-supplied header alone" — the header picks
  // which of the user's businesses this request is for; the membership
  // row is what actually grants it.
  const tenantId = headers.tenantId
  if (!tenantId) throw new AuthError('the "x-tenant-id" header is required', 401)

  const [membership] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.userId, user.userId), eq(memberships.tenantId, tenantId)))
    .limit(1)
  if (!membership) throw new AuthError(`no membership in business "${tenantId}"`, 403)

  return { kind: 'session', tenantId, userId: user.userId, role: membership.role as 'owner' | 'staff' }
}

// Item 3.9: "only owner can approve confirm-tier changes and manage
// stores, members and tokens" — a token actor can never satisfy this,
// by construction (it has no `role` to check).
export function requireOwner(actor: Actor): asserts actor is Extract<Actor, { kind: 'session' }> {
  if (actor.kind !== 'session' || actor.role !== 'owner') {
    throw new AuthError('this action requires a logged-in owner', 403)
  }
}

// Item 3.17: a stable identifier for "who/what proposed this" (tools/
// execute.ts's ToolContext.actorId) — so a caller can later filter
// list_changes by their own identifier, not just a blanket 'ai'.
export function actorId(actor: Actor): string {
  return actor.kind === 'token' ? `token:${actor.tokenId}` : `user:${actor.userId}`
}
