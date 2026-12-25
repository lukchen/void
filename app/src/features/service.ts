import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { runCalculationBlock } from './calculation.js'
import { features } from '../db/schema.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class FeatureNotFoundError extends Error {
  constructor(key: string) {
    super(`no feature "${key}"`)
    this.name = 'FeatureNotFoundError'
  }
}

export class FeatureDisabledError extends Error {
  constructor(key: string) {
    super(`feature "${key}" is disabled`)
    this.name = 'FeatureDisabledError'
  }
}

export class UnknownBlockTypeError extends Error {
  constructor(blockType: string) {
    super(`no block type "${blockType}" — only "calculation" is wired up so far (items 2.6-2.9)`)
    this.name = 'UnknownBlockTypeError'
  }
}

export type FeatureRecord = typeof features.$inferSelect

// Features are created and edited through the Writer (writer/registry.ts
// registers 'feature'), same as any core table — this is the read side,
// for looking a Feature up by its catalog key rather than its row id, the
// way a human or the AI names one ("evaluate the 'dish_cost' feature").
export async function loadFeature(db: Database, tenantId: string, key: string): Promise<FeatureRecord> {
  const [row] = await db
    .select()
    .from(features)
    .where(and(eq(features.tenantId, tenantId), eq(features.key, key)))
    .limit(1)
  if (!row) throw new FeatureNotFoundError(key)
  return row
}

// Runs a Feature's block instance and returns its current result. Always
// reads the Feature's *current* definition and the block's *current*
// inputs — there's no caching or snapshotting here, so toggling `enabled`
// or editing `params` changes the very next call's answer (rule 6 doesn't
// apply to a Feature's own definition, only to values the Feature's
// output might later be recorded onto, e.g. an order).
export async function evaluateFeature(db: Database, tenantId: string, key: string): Promise<unknown> {
  const feature = await loadFeature(db, tenantId, key)
  if (!feature.enabled) throw new FeatureDisabledError(key)

  if (feature.blockType !== 'calculation') throw new UnknownBlockTypeError(feature.blockType)
  return runCalculationBlock(db, tenantId, feature.blockKey, feature.params)
}
