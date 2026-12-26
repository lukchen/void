import { randomUUID } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { apiTokens } from '../db/business-schema.js'
import { generateOpaqueToken, hashOpaqueToken } from './tokens.js'

type Database = NodePgDatabase<Record<string, unknown>>
type ApiTokenRow = typeof apiTokens.$inferSelect

export interface CreatedApiToken {
  id: string
  token: string
}

// Item 3.9: "created and revoked by an owner, shown once, stored
// hashed" — the plaintext `token` in the return value is the only time
// it's ever available; the row itself only ever holds the hash.
export async function createApiToken(
  db: Database,
  tenantId: string,
  createdByUserId: string,
  name?: string,
): Promise<CreatedApiToken> {
  const token = generateOpaqueToken()
  const id = randomUUID()
  await db.insert(apiTokens).values({ id, tenantId, tokenHash: hashOpaqueToken(token), name, createdByUserId })
  return { id, token }
}

export interface ResolvedApiToken {
  tokenId: string
  tenantId: string
}

// A revoked token resolves to nothing (`revokedAt` is checked, not just
// looked up) — "a revoked token stops working at once" (3.9's acceptance).
export async function resolveApiToken(db: Database, token: string): Promise<ResolvedApiToken | null> {
  const [row] = await db
    .select({ tokenId: apiTokens.id, tenantId: apiTokens.tenantId })
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, hashOpaqueToken(token)), isNull(apiTokens.revokedAt)))
    .limit(1)
  if (!row) return null

  // Item 3.11: "when each AI last connected" — stamped on every actual
  // resolution (every tool call this token makes), not just at creation.
  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.tokenId))
  return row
}

export async function listApiTokens(db: Database, tenantId: string): Promise<ApiTokenRow[]> {
  return db.select().from(apiTokens).where(eq(apiTokens.tenantId, tenantId))
}

// Scoped to the caller's own tenant — an owner can only revoke their own
// business's tokens, never another business's by guessing an id.
export async function revokeApiToken(db: Database, tenantId: string, tokenId: string): Promise<boolean> {
  const result = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.tenantId, tenantId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id })
  return result.length > 0
}
