import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { hashPassword } from '../auth/password.js'
import { registerStandardUnitConversions } from '../blocks/unit-conversion.js'
import { registerStoreEntityType } from '../catalog/business-entities.js'
import { registerCoreEntityTypes } from '../catalog/core-entities.js'
import { registerFeatureEntityType } from '../catalog/feature-entities.js'
import { registerGraphEntityTypes } from '../catalog/graph-entities.js'
import { registerOutputEntityType } from '../catalog/output-entities.js'
import { registerProvenanceEntityTypes } from '../catalog/provenance-entities.js'
import { Catalog } from '../catalog/service.js'
import { registerTriggerEntityType } from '../catalog/trigger-entities.js'
import { registerUnitConversionEntityTypes } from '../catalog/unit-conversion-entities.js'
import { registerEntityAliasEntityType } from '../catalog/vector-entities.js'
import { registerViewEntityType } from '../catalog/view-entities.js'
import { businesses, memberships, stores, users } from '../db/business-schema.js'
import type { CreateBusinessInput, UpdateBusinessInput } from './schemas.js'

export type Database = NodePgDatabase<Record<string, unknown>>
export type Executor = Database | Parameters<Parameters<Database['transaction']>[0]>[0]

export class BusinessError extends Error {}

// The one list of "every entity type a tenant needs registered" — item
// 3.6 exists so this never has to be copied: initialiseBusiness is the
// only caller, and the seed script calls initialiseBusiness instead of
// duplicating this list itself (that duplication is exactly what drifted
// before this item).
async function registerAllEntityTypes(catalog: Catalog): Promise<void> {
  await registerCoreEntityTypes(catalog)
  await registerStoreEntityType(catalog)
  await registerProvenanceEntityTypes(catalog)
  await registerGraphEntityTypes(catalog)
  await registerFeatureEntityType(catalog)
  await registerViewEntityType(catalog)
  await registerTriggerEntityType(catalog)
  await registerOutputEntityType(catalog)
  await registerEntityAliasEntityType(catalog)
  await registerUnitConversionEntityTypes(catalog)
}

// registerAllEntityTypes used to run exactly once, at business creation —
// a tenant created before some default field's type or description
// changed in one of the registerXEntityTypes functions above kept the
// catalog row exactly as it was at creation time, forever, even though
// the actual core-table column (and the code reading it) had moved on.
// catalog/service.ts's registerEntityType/addField/addRelation/registerUnit
// now upsert by (tenant, key) rather than plain-inserting, so re-running
// this for a tenant that already has these rows updates the catalog's
// *description* of a field to match the current code — never the field's
// actual data in the core tables, so there is nothing to lose. Called once
// per server start (src/index.ts) for every existing business, so this
// reconciliation is automatic, not a migration or a manual step.
//
// `tenantIds` scopes the sync to specific businesses instead of every one
// — omitted in the one real caller (src/index.ts, at startup), but used
// by tests so verifying this doesn't mean re-registering every business
// any test file has ever left behind in the shared test database.
export async function syncCatalogDefaults(db: Database, tenantIds?: string[]): Promise<void> {
  const rows = tenantIds
    ? tenantIds.map((id) => ({ id }))
    : await db.select({ id: businesses.id }).from(businesses)
  for (const { id } of rows) {
    await registerAllEntityTypes(new Catalog(db, id))
  }
}

interface NewBusinessAndStore {
  businessId: string
  storeId: string
}

// Shared by every way a business comes into existence: bootstrapping the
// very first one with a brand-new owner account (initialiseBusiness, used
// by `npm run business:create` and the seed script), an already-logged-in
// user adding a second business of their own entirely from the UI
// (createBusinessForOwner, item 3.11), and item 3.18's local-mode setup
// (src/setup/service.ts, which supplies its own sentinel owner rather
// than a brand-new one) — a business always gets its first store and
// every catalog entity type registered in the same transaction, never one
// without the other.
export async function createBusinessWithFirstStore(
  tx: Executor,
  input: CreateBusinessInput & { businessId?: string },
): Promise<NewBusinessAndStore> {
  const [business] = await tx
    .insert(businesses)
    .values({
      ...(input.businessId ? { id: input.businessId } : {}),
      name: input.businessName,
      timezone: input.timezone,
      defaultLanguage: input.defaultLanguage ?? 'zh',
      currency: input.currency ?? 'USD',
    })
    .returning()
  if (!business) throw new Error('business insert returned no row')

  const [store] = await tx
    .insert(stores)
    .values({
      tenantId: business.id,
      name: input.storeName,
      timezone: input.storeTimezone ?? input.timezone,
      address: input.storeAddress,
    })
    .returning()
  if (!store) throw new Error('store insert returned no row')

  const catalog = new Catalog(tx as unknown as Database, business.id)
  await registerAllEntityTypes(catalog)
  // Item 3.20: every business gets the standard unit conversions so a
  // recipe can cost out with no setup — see src/blocks/unit-conversion.ts.
  await registerStandardUnitConversions(tx as unknown as Database, business.id)

  return { businessId: business.id, storeId: store.id }
}

export interface InitialiseBusinessInput extends CreateBusinessInput {
  ownerEmail: string
  ownerPassword: string
  ownerName?: string
  // Only for the seed script, which needs a fixed, well-known id across
  // reseeds rather than a fresh random one every run (see
  // seed-noodlefan.ts's NOODLEFAN_TENANT_ID). Omitted in every other
  // caller, including npm run business:create.
  businessId?: string
}

export interface InitialiseBusinessResult {
  businessId: string
  storeId: string
  ownerId: string
}

// The actual work, factored out so item 3.18's setup flow can run it
// inside a transaction it already opened itself (to hold its own
// "zero users yet" guard and the create in one atomic unit — see
// src/setup/service.ts) rather than nesting a second `db.transaction`.
export async function initialiseBusinessTx(
  tx: Executor,
  input: InitialiseBusinessInput,
): Promise<InitialiseBusinessResult> {
  const { businessId, storeId } = await createBusinessWithFirstStore(tx, input)

  const [owner] = await tx
    .insert(users)
    .values({
      email: input.ownerEmail,
      passwordHash: hashPassword(input.ownerPassword),
      name: input.ownerName,
    })
    .returning()
  if (!owner) throw new Error('user insert returned no row')

  await tx.insert(memberships).values({ tenantId: businessId, userId: owner.id, role: 'owner' })

  return { businessId, storeId, ownerId: owner.id }
}

// Creates the business, its first store and owner, and registers every
// catalog entity type for it — in one transaction, so a failure partway
// through (a duplicate owner email, say) never leaves a business with no
// store or no catalog. GET /tools for a business this created lists the
// same generated tools as any other (item 3.6's acceptance).
export async function initialiseBusiness(
  db: Database,
  input: InitialiseBusinessInput,
): Promise<InitialiseBusinessResult> {
  return db.transaction((tx) => initialiseBusinessTx(tx, input))
}

// Item 3.11: "an owner creates a second business... entirely in the UI"
// — ownerId is an existing, already-authenticated user (resolved from
// their session, never a client-supplied id), so this never creates a
// new login, only a new business owned by the one they're already
// using.
export async function createBusinessForOwner(
  db: Database,
  ownerId: string,
  input: CreateBusinessInput,
): Promise<NewBusinessAndStore> {
  return db.transaction(async (tx) => {
    const { businessId, storeId } = await createBusinessWithFirstStore(tx, input)
    await tx.insert(memberships).values({ tenantId: businessId, userId: ownerId, role: 'owner' })
    return { businessId, storeId }
  })
}

export async function updateBusiness(db: Database, tenantId: string, input: UpdateBusinessInput): Promise<void> {
  if (Object.keys(input).length === 0) return
  await db.update(businesses).set(input).where(eq(businesses.id, tenantId))
}

export interface BusinessDetails {
  id: string
  name: string
  currency: string
  timezone: string
  defaultLanguage: string
}

// Item 3.11: the edit form needs to show current values, not just
// accept new ones blind — this is what GET /business reads.
export async function getBusiness(db: Database, tenantId: string): Promise<BusinessDetails | null> {
  const [row] = await db
    .select({
      id: businesses.id,
      name: businesses.name,
      currency: businesses.currency,
      timezone: businesses.timezone,
      defaultLanguage: businesses.defaultLanguage,
    })
    .from(businesses)
    .where(eq(businesses.id, tenantId))
    .limit(1)
  return row ?? null
}

export interface MemberRow {
  userId: string
  email: string
  name: string | null
  role: 'owner' | 'staff'
  createdAt: Date
}

export async function listMembers(db: Database, tenantId: string): Promise<MemberRow[]> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      role: memberships.role,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(eq(memberships.tenantId, tenantId))
  return rows.map((row) => ({ ...row, role: row.role as 'owner' | 'staff' }))
}

async function countOwners(db: Database, tenantId: string): Promise<number> {
  const rows = await db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, 'owner')))
  return rows.length
}

// Item 3.11: "add... members". If `email` already has a Void account
// (the same person is a member of another business too — 3.6 confirmed
// this is a real case), that account is reused and `password` is
// ignored; otherwise a new account is created with the password given
// here (no invite email in v1, same constraint 3.9 already accepted for
// password resets — the owner sets it and tells the person directly).
export async function addMember(
  db: Database,
  tenantId: string,
  input: { email: string; role: 'owner' | 'staff'; password?: string; name?: string },
): Promise<MemberRow> {
  return db.transaction(async (tx) => {
    const [existingUser] = await tx.select().from(users).where(eq(users.email, input.email)).limit(1)

    let userId: string
    let name: string | null
    if (existingUser) {
      userId = existingUser.id
      name = existingUser.name
    } else {
      if (!input.password) {
        throw new BusinessError(`"${input.email}" has no Void account yet — set an initial password for it`)
      }
      const [created] = await tx
        .insert(users)
        .values({ email: input.email, passwordHash: hashPassword(input.password), name: input.name })
        .returning()
      if (!created) throw new Error('user insert returned no row')
      userId = created.id
      name = created.name
    }

    const [existingMembership] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)))
      .limit(1)
    if (existingMembership) {
      throw new BusinessError(`"${input.email}" is already a member of this business`)
    }

    const [membership] = await tx
      .insert(memberships)
      .values({ tenantId, userId, role: input.role })
      .returning()
    if (!membership) throw new Error('membership insert returned no row')

    return { userId, email: input.email, name, role: input.role, createdAt: membership.createdAt }
  })
}

// "the last owner cannot be removed" (3.11's acceptance) — the same
// guard applies to demoting the last owner to staff: either way would
// leave the business with no one who can approve a confirm-tier change
// or manage its tokens (rule 8/3.9).
export async function updateMemberRole(
  db: Database,
  tenantId: string,
  userId: string,
  role: 'owner' | 'staff',
): Promise<void> {
  if (role !== 'owner') {
    const owners = await countOwners(db, tenantId)
    const [membership] = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)))
      .limit(1)
    if (membership?.role === 'owner' && owners <= 1) {
      throw new BusinessError('the last owner cannot be demoted — promote someone else first')
    }
  }
  const result = await db
    .update(memberships)
    .set({ role })
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)))
    .returning({ userId: memberships.userId })
  if (result.length === 0) throw new BusinessError('no such member')
}

export async function removeMember(db: Database, tenantId: string, userId: string): Promise<void> {
  const [membership] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)))
    .limit(1)
  if (!membership) throw new BusinessError('no such member')

  if (membership.role === 'owner') {
    const owners = await countOwners(db, tenantId)
    if (owners <= 1) throw new BusinessError('the last owner cannot be removed')
  }

  await db.delete(memberships).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)))
}
