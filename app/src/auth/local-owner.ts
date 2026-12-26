import { randomBytes } from 'node:crypto'
import { and, eq, notInArray } from 'drizzle-orm'
import type { Executor } from '../business/service.js'
import { memberships, users } from '../db/business-schema.js'
import { NOODLEFAN_OWNER_EMAIL } from '../db/seed-constants.js'
import { hashPassword } from './password.js'
import type { LoggedInUser } from './session-service.js'

// Item 3.18: "local mode acts as one built-in local owner, created
// automatically". A fixed, well-known email (same trick as the seed
// script's own NOODLEFAN_OWNER_EMAIL) rather than a dedicated column,
// since there is at most one of these per installation and nothing else
// needs to query for it any other way.
export const LOCAL_OWNER_EMAIL = 'local-owner@void.local'

interface OwnerRow {
  id: string
  email: string
  name: string | null
  locale: string
}

function toLoggedInUser(row: OwnerRow): LoggedInUser {
  return { userId: row.id, email: row.email, name: row.name, locale: row.locale }
}

// Item 3.18: "if exactly one real owner already exists, act as that one"
// — pulled out as its own pure function (unit-tested directly in
// tests/local-owner.test.ts) so this exact boundary doesn't depend on a
// database at all. Two or more real owners existing at once is ambiguous
// (there is no way to guess which one a loopback request "is"), so that
// case resolves to null — same as no owner at all, which falls through to
// requiring a real login rather than silently picking one. Dedup by id:
// the same owner can have an owner membership on more than one business.
export function pickSingleRealOwner(rows: OwnerRow[]): OwnerRow | null {
  const uniqueById = new Map(rows.map((row) => [row.id, row]))
  return uniqueById.size === 1 ? [...uniqueById.values()][0]! : null
}

// A "real" owner is anyone with an owner membership who isn't one of the
// two well-known placeholder accounts (the seed demo's, or this
// sentinel's own). This only ever has a candidate at all if the business
// was bootstrapped some other way (`business:create`, or a login from
// before local mode) — local-mode setup itself (performSetup) never
// creates one.
async function resolveRealOwner(db: Executor): Promise<LoggedInUser | null> {
  const rows = await db
    .select({ id: users.id, email: users.email, name: users.name, locale: users.locale })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(and(eq(memberships.role, 'owner'), notInArray(users.email, [NOODLEFAN_OWNER_EMAIL, LOCAL_OWNER_EMAIL])))

  const picked = pickSingleRealOwner(rows)
  return picked ? toLoggedInUser(picked) : null
}

// Read-only: never creates the sentinel account. Used by `GET /auth/me`
// (and, from item 3.19 on, the MCP stdio connection) to answer "who is
// this request acting as" — only `performSetup` ever brings the sentinel
// into existence, and only once, on the one explicit "create my
// business" submission.
export async function resolveLocalModeUser(db: Executor): Promise<LoggedInUser | null> {
  const realOwner = await resolveRealOwner(db)
  if (realOwner) return realOwner

  const [sentinel] = await db
    .select({ id: users.id, email: users.email, name: users.name, locale: users.locale })
    .from(users)
    .where(eq(users.email, LOCAL_OWNER_EMAIL))
    .limit(1)
  return sentinel ? toLoggedInUser(sentinel) : null
}

// Item 3.18: creates the sentinel the first (and only) time it's needed.
// The password is random and never surfaced anywhere — this account is
// never logged into, only ever auto-resolved in local mode — but it still
// needs *some* value to satisfy `users.password_hash`'s NOT NULL (no
// schema change for a placeholder that exists only in local mode).
export async function ensureLocalOwnerUser(tx: Executor): Promise<string> {
  const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, LOCAL_OWNER_EMAIL)).limit(1)
  if (existing) return existing.id

  const [created] = await tx
    .insert(users)
    .values({ email: LOCAL_OWNER_EMAIL, passwordHash: hashPassword(randomBytes(32).toString('hex')) })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id })
  if (created) return created.id

  // Lost a race with a concurrent insert between the SELECT and INSERT
  // above — performSetup's advisory lock already serializes the one
  // caller that matters, but this function has no caller-specific lock of
  // its own, so re-reading rather than assuming is the safe fallback.
  const [raced] = await tx.select({ id: users.id }).from(users).where(eq(users.email, LOCAL_OWNER_EMAIL)).limit(1)
  if (!raced) throw new Error('local owner user disappeared immediately after insert')
  return raced.id
}
