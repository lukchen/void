import { ne, sql } from 'drizzle-orm'
import { ensureLocalOwnerUser } from '../auth/local-owner.js'
import { setUserLocale } from '../auth/session-service.js'
import { createBusinessWithFirstStore, type Database, type Executor, type InitialiseBusinessResult } from '../business/service.js'
import { businesses, memberships } from '../db/business-schema.js'
import { NOODLEFAN_TENANT_ID } from '../db/seed-constants.js'
import { isLocalMode } from '../local-mode.js'
import type { SetupInput } from './schemas.js'

export class SetupError extends Error {
  constructor(
    message: string,
    public readonly status: 403 | 409,
  ) {
    super(message)
    this.name = 'SetupError'
  }
}

// A fixed, arbitrary key for a single Postgres advisory lock — there is no
// one row to lock for "has any real business been created yet", since the
// condition spans the whole `businesses` table, not a row that exists.
const SETUP_LOCK_KEY = 738_291_046

// The seed script's own demo business must not count — a database that
// only has NoodleFan's demo data loaded still needs to offer the real
// setup flow (plan/backlog.md item 3.18's "an existing seed-only database
// must not block setup").
async function countRealBusinesses(tx: Executor): Promise<number> {
  const rows = await tx.select({ id: businesses.id }).from(businesses).where(ne(businesses.id, NOODLEFAN_TENANT_ID))
  return rows.length
}

// Pulled out as its own pure function so the one boundary that actually
// matters (zero vs. not) is unit-testable without a database at all — see
// tests/setup.test.ts, and that file's own comment for why the
// integration tests below only assert the DB-backed wrapper in the
// direction that's safe against a shared test database.
export function needsSetupFromCount(realBusinessCount: number): boolean {
  return realBusinessCount === 0
}

export async function needsSetup(db: Database): Promise<boolean> {
  return isLocalMode && needsSetupFromCount(await countRealBusinesses(db))
}

// Item 3.18: "first run asks one question: the restaurant's name... two
// submissions at once must not create two businesses." The advisory lock
// serializes any concurrent calls (two browser tabs submitting the form
// at once) before either can see the other's write — an ordinary row lock
// has nothing to attach to here, since the condition is "no qualifying
// row exists yet", not "this row is being changed". Deliberately checks
// "has any real business been created", not "can an actor be resolved" —
// those are different questions (the latter, resolveLocalModeUser, is
// about who already-set-up requests act as; this is about whether setup
// itself is still open at all), and conflating them would let setup run
// again in the rare case of two or more ambiguous real owners.
export async function performSetup(db: Database, input: SetupInput): Promise<InitialiseBusinessResult> {
  if (!isLocalMode) throw new SetupError('setup is only available in local mode', 403)

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${SETUP_LOCK_KEY})`)
    if (!needsSetupFromCount(await countRealBusinesses(tx))) {
      throw new SetupError('setup has already been completed', 409)
    }

    const ownerId = await ensureLocalOwnerUser(tx)
    // "Follow the browser's language" applies to the signed-in owner's
    // own locale too, not just the business's — otherwise the shell
    // flips back to the sentinel's schema-default locale the moment
    // /auth/me resolves it, right after a setup form that was itself
    // shown in the owner's own detected language.
    if (input.defaultLanguage) await setUserLocale(tx, ownerId, input.defaultLanguage)
    const { businessId, storeId } = await createBusinessWithFirstStore(tx, {
      businessName: input.businessName,
      storeName: input.storeName,
      timezone: input.timezone,
      defaultLanguage: input.defaultLanguage,
    })
    await tx.insert(memberships).values({ tenantId: businessId, userId: ownerId, role: 'owner' })
    return { businessId, storeId, ownerId }
  })
}
