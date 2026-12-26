import { randomUUID } from 'node:crypto'
import { and, eq, gt } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { sessions, users } from '../db/business-schema.js'
import { verifyPassword } from './password.js'
import { generateOpaqueToken, hashOpaqueToken } from './tokens.js'

type Database = NodePgDatabase<Record<string, unknown>>

// No sliding renewal for v1 (backlog doesn't ask for one) — a session is
// good for 30 days from login, then the user signs in again.
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

export interface LoggedInUser {
  userId: string
  email: string
  name: string | null
}

// Returns null on a bad email or password — same message either way at
// the call site (index.ts), so a caller can't use this to enumerate
// registered emails. Rate limiting the call itself is the HTTP layer's
// job (auth/rate-limit.ts), not this function's.
export async function verifyLogin(db: Database, email: string, password: string): Promise<LoggedInUser | null> {
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1)
  if (!user) return null
  if (!verifyPassword(password, user.passwordHash)) return null
  return { userId: user.id, email: user.email, name: user.name }
}

export async function createSession(db: Database, userId: string): Promise<string> {
  const token = generateOpaqueToken()
  await db.insert(sessions).values({
    id: randomUUID(),
    userId,
    tokenHash: hashOpaqueToken(token),
    expiresAt: new Date(Date.now() + SESSION_LIFETIME_MS),
  })
  return token
}

export async function resolveSession(db: Database, token: string): Promise<LoggedInUser | null> {
  const tokenHash = hashOpaqueToken(token)
  const [row] = await db
    .select({ userId: users.id, email: users.email, name: users.name })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
    .limit(1)
  return row ?? null
}

export async function destroySession(db: Database, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashOpaqueToken(token)))
}
