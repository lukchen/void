import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { catalogEntityTypes, catalogFields, catalogRelations, catalogUnits } from '../db/schema.js'
import {
  type BilingualText,
  type EntityTypeInput,
  type FieldInput,
  type RelationInput,
  type RiskTier,
  type UnitInput,
  entityTypeInput,
  fieldInput,
  relationInput,
  unitInput,
} from './schemas.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class CatalogNotFoundError extends Error {
  constructor(kind: string, key: string) {
    super(`catalog ${kind} "${key}" not found`)
    this.name = 'CatalogNotFoundError'
  }
}

function assertInserted<T>(row: T | undefined): T {
  if (!row) throw new Error('insert returned no row')
  return row
}

export interface EntityTypeRecord {
  key: string
  name: BilingualText
  description: Partial<BilingualText>
  createRiskTier: RiskTier
}

export interface FieldRecord {
  entityTypeKey: string
  key: string
  type: FieldInput['type']
  unitKey?: string
  refEntityTypeKey?: string
  required: boolean
  riskTier: RiskTier
  name: BilingualText
  description: Partial<BilingualText>
}

// The catalog API: the only way anything — kernel code, a user, the AI —
// registers or reads what entity types, fields, relations and units exist.
// No caller writes to catalog_* tables directly.
export class Catalog {
  constructor(
    private readonly db: Database,
    private readonly tenantId: string,
  ) {}

  // Upsert, not a plain insert: the kernel's own default units/entity
  // types/fields (everything registerAllEntityTypes and its callees
  // register — see src/business/service.ts) get re-registered for every
  // existing tenant whenever the server starts (syncCatalogDefaults), so a
  // field whose type or description changed in code reaches tenants that
  // already existed, not just new ones. An entity type or field a tenant
  // (or their AI) created under its own key is never touched by this —
  // upserting only overwrites a row whose key this call names, which is
  // always a kernel-chosen key for the kernel's own callers.
  async registerUnit(input: UnitInput) {
    const parsed = unitInput.parse(input)
    const [row] = await this.db
      .insert(catalogUnits)
      .values({
        tenantId: this.tenantId,
        key: parsed.key,
        nameZh: parsed.name.zh,
        nameEn: parsed.name.en,
        descriptionZh: parsed.description?.zh,
        descriptionEn: parsed.description?.en,
      })
      .onConflictDoUpdate({
        target: [catalogUnits.tenantId, catalogUnits.key],
        set: {
          nameZh: parsed.name.zh,
          nameEn: parsed.name.en,
          descriptionZh: parsed.description?.zh,
          descriptionEn: parsed.description?.en,
        },
      })
      .returning()
    return assertInserted(row)
  }

  async registerEntityType(input: EntityTypeInput) {
    const parsed = entityTypeInput.parse(input)
    const [row] = await this.db
      .insert(catalogEntityTypes)
      .values({
        tenantId: this.tenantId,
        key: parsed.key,
        nameZh: parsed.name.zh,
        nameEn: parsed.name.en,
        descriptionZh: parsed.description?.zh,
        descriptionEn: parsed.description?.en,
        createRiskTier: parsed.createRiskTier,
      })
      .onConflictDoUpdate({
        target: [catalogEntityTypes.tenantId, catalogEntityTypes.key],
        set: {
          nameZh: parsed.name.zh,
          nameEn: parsed.name.en,
          descriptionZh: parsed.description?.zh,
          descriptionEn: parsed.description?.en,
          createRiskTier: parsed.createRiskTier,
        },
      })
      .returning()
    return assertInserted(row)
  }

  async addField(input: FieldInput) {
    const parsed = fieldInput.parse(input)

    const entityType = await this.findEntityTypeRow(parsed.entityTypeKey)
    if (!entityType) throw new CatalogNotFoundError('entity type', parsed.entityTypeKey)

    let unitId: string | undefined
    if (parsed.unitKey) {
      const unit = await this.findUnitRow(parsed.unitKey)
      if (!unit) throw new CatalogNotFoundError('unit', parsed.unitKey)
      unitId = unit.id
    }

    const [row] = await this.db
      .insert(catalogFields)
      .values({
        tenantId: this.tenantId,
        entityTypeId: entityType.id,
        key: parsed.key,
        type: parsed.type,
        unitId,
        refEntityTypeKey: parsed.refEntityTypeKey,
        required: parsed.required,
        riskTier: parsed.riskTier,
        nameZh: parsed.name.zh,
        nameEn: parsed.name.en,
        descriptionZh: parsed.description?.zh,
        descriptionEn: parsed.description?.en,
      })
      .onConflictDoUpdate({
        target: [catalogFields.tenantId, catalogFields.entityTypeId, catalogFields.key],
        set: {
          type: parsed.type,
          unitId,
          refEntityTypeKey: parsed.refEntityTypeKey,
          required: parsed.required,
          riskTier: parsed.riskTier,
          nameZh: parsed.name.zh,
          nameEn: parsed.name.en,
          descriptionZh: parsed.description?.zh,
          descriptionEn: parsed.description?.en,
        },
      })
      .returning()
    return assertInserted(row)
  }

  async addRelation(input: RelationInput) {
    const parsed = relationInput.parse(input)

    const [from, to] = await Promise.all([
      this.findEntityTypeRow(parsed.fromEntityTypeKey),
      this.findEntityTypeRow(parsed.toEntityTypeKey),
    ])
    if (!from) throw new CatalogNotFoundError('entity type', parsed.fromEntityTypeKey)
    if (!to) throw new CatalogNotFoundError('entity type', parsed.toEntityTypeKey)

    const [row] = await this.db
      .insert(catalogRelations)
      .values({
        tenantId: this.tenantId,
        key: parsed.key,
        fromEntityTypeId: from.id,
        toEntityTypeId: to.id,
        nameZh: parsed.name.zh,
        nameEn: parsed.name.en,
        descriptionZh: parsed.description?.zh,
        descriptionEn: parsed.description?.en,
      })
      .onConflictDoUpdate({
        target: [catalogRelations.tenantId, catalogRelations.key],
        set: {
          fromEntityTypeId: from.id,
          toEntityTypeId: to.id,
          nameZh: parsed.name.zh,
          nameEn: parsed.name.en,
          descriptionZh: parsed.description?.zh,
          descriptionEn: parsed.description?.en,
        },
      })
      .returning()
    return assertInserted(row)
  }

  async getEntityType(key: string): Promise<(EntityTypeRecord & { fields: FieldRecord[] }) | null> {
    const entityType = await this.findEntityTypeRow(key)
    if (!entityType) return null

    const fieldRows = await this.db
      .select({ field: catalogFields, unitKey: catalogUnits.key })
      .from(catalogFields)
      .leftJoin(catalogUnits, eq(catalogFields.unitId, catalogUnits.id))
      .where(and(eq(catalogFields.tenantId, this.tenantId), eq(catalogFields.entityTypeId, entityType.id)))

    return {
      key: entityType.key,
      name: { zh: entityType.nameZh, en: entityType.nameEn },
      description: { zh: entityType.descriptionZh ?? undefined, en: entityType.descriptionEn ?? undefined },
      createRiskTier: entityType.createRiskTier as RiskTier,
      fields: fieldRows.map(({ field, unitKey }) => ({
        entityTypeKey: key,
        key: field.key,
        type: field.type as FieldInput['type'],
        unitKey: unitKey ?? undefined,
        refEntityTypeKey: field.refEntityTypeKey ?? undefined,
        required: field.required,
        riskTier: field.riskTier as RiskTier,
        name: { zh: field.nameZh, en: field.nameEn },
        description: { zh: field.descriptionZh ?? undefined, en: field.descriptionEn ?? undefined },
      })),
    }
  }

  // Every entity type currently registered for this tenant — the
  // enumeration a tool generator (src/tools/generate.ts) walks to produce
  // one set of tools per type, so a newly registered type gets tools with
  // no code change.
  async listEntityTypes(): Promise<string[]> {
    const rows = await this.db
      .select({ key: catalogEntityTypes.key })
      .from(catalogEntityTypes)
      .where(eq(catalogEntityTypes.tenantId, this.tenantId))
    return rows.map((row) => row.key)
  }

  private async findEntityTypeRow(key: string) {
    const [row] = await this.db
      .select()
      .from(catalogEntityTypes)
      .where(and(eq(catalogEntityTypes.tenantId, this.tenantId), eq(catalogEntityTypes.key, key)))
      .limit(1)
    return row
  }

  private async findUnitRow(key: string) {
    const [row] = await this.db
      .select()
      .from(catalogUnits)
      .where(and(eq(catalogUnits.tenantId, this.tenantId), eq(catalogUnits.key, key)))
      .limit(1)
    return row
  }
}
