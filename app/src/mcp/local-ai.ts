import { and, eq, ne } from 'drizzle-orm'
import { resolveLocalModeUser } from '../auth/local-owner.js'
import type { Executor } from '../business/service.js'
import { businesses, memberships, users } from '../db/business-schema.js'
import { NOODLEFAN_TENANT_ID } from '../db/seed-constants.js'

export class LocalAiSetupError extends Error {}

// Pure, exported for its own direct unit tests — the actual decision,
// isolated from resolving the actor and querying memberships, which a
// full-suite run exercises concurrently against the same shared local
// owner from other test files (setup.test.ts, local-owner.test.ts),
// making the 0/1/2+ business counts for that one actor impossible to
// pin down deterministically at this level.
export function pickLocalAiTenant(ownedRealTenantIds: readonly string[], chosenTenantId: string | null): string {
  if (ownedRealTenantIds.length === 0) {
    throw new LocalAiSetupError('No business exists yet. Open Void in a browser and finish setup first.')
  }
  if (ownedRealTenantIds.length === 1) return ownedRealTenantIds[0]!
  if (chosenTenantId && ownedRealTenantIds.includes(chosenTenantId)) return chosenTenantId
  throw new LocalAiSetupError(
    'More than one business exists. Choose which one the local AI connects to in Settings, under "Connect your AI".',
  )
}

// Item 3.19: "with one real business, use it. With several, use the one
// chosen in Settings... the seed demo business is never chosen
// automatically." Consulted on every call (item 3.30), so finishing setup
// or choosing another business reaches an AI that is already running.
export async function resolveLocalAiTenant(db: Executor): Promise<{ tenantId: string; userId: string }> {
  const actor = await resolveLocalModeUser(db)
  if (!actor) {
    throw new LocalAiSetupError('Void has not been set up yet. Open it in a browser and finish setup before connecting an AI.')
  }

  const rows = await db
    .select({ tenantId: memberships.tenantId })
    .from(memberships)
    .innerJoin(businesses, eq(memberships.tenantId, businesses.id))
    .where(and(eq(memberships.userId, actor.userId), ne(businesses.id, NOODLEFAN_TENANT_ID)))
  const tenantIds = rows.map((row) => row.tenantId)

  const [user] = await db.select({ localAiTenantId: users.localAiTenantId }).from(users).where(eq(users.id, actor.userId)).limit(1)

  const tenantId = pickLocalAiTenant(tenantIds, user?.localAiTenantId ?? null)
  return { tenantId, userId: actor.userId }
}

// Item 3.30: "switch business in Settings". Membership is the caller's to
// check first (the HTTP layer's requireOwner), same as every other setting.
export async function chooseLocalAiTenant(db: Executor, userId: string, tenantId: string): Promise<void> {
  await db.update(users).set({ localAiTenantId: tenantId }).where(eq(users.id, userId))
}

// Which business the local AI would act on right now, or null when that
// is not decided (nothing set up, or several with none chosen).
export async function currentLocalAiBusiness(db: Executor): Promise<{ id: string; name: string } | null> {
  try {
    const { tenantId } = await resolveLocalAiTenant(db)
    const [row] = await db.select({ id: businesses.id, name: businesses.name }).from(businesses).where(eq(businesses.id, tenantId)).limit(1)
    return row ?? null
  } catch (error) {
    if (error instanceof LocalAiSetupError) return null
    throw error
  }
}
