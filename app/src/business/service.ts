import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { hashPassword } from '../auth/password.js'
import { registerStoreEntityType } from '../catalog/business-entities.js'
import { registerCoreEntityTypes } from '../catalog/core-entities.js'
import { registerFeatureEntityType } from '../catalog/feature-entities.js'
import { registerGraphEntityTypes } from '../catalog/graph-entities.js'
import { registerOutputEntityType } from '../catalog/output-entities.js'
import { registerProvenanceEntityTypes } from '../catalog/provenance-entities.js'
import { Catalog } from '../catalog/service.js'
import { registerTriggerEntityType } from '../catalog/trigger-entities.js'
import { registerEntityAliasEntityType } from '../catalog/vector-entities.js'
import { registerViewEntityType } from '../catalog/view-entities.js'
import { businesses, memberships, stores, users } from '../db/business-schema.js'

type Database = NodePgDatabase<Record<string, unknown>>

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
}

export interface InitialiseBusinessInput {
  businessName: string
  timezone: string
  defaultLanguage?: string
  currency?: string
  storeName: string
  storeTimezone?: string
  storeAddress?: string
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

// Creates the business, its first store and owner, and registers every
// catalog entity type for it — in one transaction, so a failure partway
// through (a duplicate owner email, say) never leaves a business with no
// store or no catalog. GET /tools for a business this created lists the
// same generated tools as any other (item 3.6's acceptance).
export async function initialiseBusiness(
  db: Database,
  input: InitialiseBusinessInput,
): Promise<InitialiseBusinessResult> {
  return db.transaction(async (tx) => {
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

    const [owner] = await tx
      .insert(users)
      .values({
        email: input.ownerEmail,
        passwordHash: hashPassword(input.ownerPassword),
        name: input.ownerName,
      })
      .returning()
    if (!owner) throw new Error('user insert returned no row')

    await tx.insert(memberships).values({
      tenantId: business.id,
      userId: owner.id,
      role: 'owner',
    })

    const catalog = new Catalog(tx as unknown as Database, business.id)
    await registerAllEntityTypes(catalog)

    return { businessId: business.id, storeId: store.id, ownerId: owner.id }
  })
}
