import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { type changeRecords, ingredients, quotes } from '../db/schema.js'
import { requiresIndividualConfirmation } from '../writer/individual-confirmation.js'
import { findPreferredQuote } from './cost.js'
import { QUOTE_PRICE_FIELDS } from './pack-price.js'

type Database = NodePgDatabase<Record<string, unknown>>
type ChangeRecord = typeof changeRecords.$inferSelect

const DECIDES_PRICE = [...QUOTE_PRICE_FIELDS, 'unit', 'preferred', 'quoted_at', 'ingredient_id']

export interface PriceInForce {
  price: string
  unit: string
}

// The price an ingredient's cost uses now, if this change to a quote would
// put another in its place. Null for anything else: a first price, an older
// one, or one from a supplier that is not used.
export async function quotePriceReplaced(db: Database, tenantId: string, record: ChangeRecord): Promise<PriceInForce | null> {
  if (record.entityTypeKey !== 'quote') return null
  const patch = record.patch as Record<string, unknown>
  let ingredientId = patch.ingredient_id as string | undefined
  if (record.operation === 'update') {
    if (!DECIDES_PRICE.some((key) => key in patch)) return null
    const [row] = await db.select({ ingredientId: quotes.ingredientId }).from(quotes).where(and(eq(quotes.tenantId, tenantId), eq(quotes.id, record.rowId)))
    ingredientId = row?.ingredientId
  } else if (patch.preferred !== true) return null
  if (!ingredientId) return null

  const inForce = await findPreferredQuote(db, tenantId, ingredientId)
  if (!inForce) return null
  if (record.operation === 'update') {
    if (inForce.id !== record.rowId && patch.preferred !== true) return null
  } else if (inForce.quotedAt !== null) {
    const quotedAt = patch.quoted_at ? new Date(patch.quoted_at as string) : null
    if (quotedAt === null || quotedAt < inForce.quotedAt) return null
  }
  return { price: inForce.pricePerUnit, unit: inForce.unit }
}

// Rule 8: replacing a price in force, or anything on allergens, is one
// confirmation each. Whether a supplier's price replaces one is only known
// from the data, which is what this adds to requiresIndividualConfirmation.
// With `lock`, for Writer.approve's transaction: the ingredient is locked,
// so two first prices for it cannot both find it without one.
export async function needsItsOwnConfirmation(db: Database, tenantId: string, record: ChangeRecord, { lock = false } = {}): Promise<boolean> {
  const patch = record.patch as Record<string, unknown>
  if (requiresIndividualConfirmation(record.entityTypeKey, patch)) return true
  if (lock && record.entityTypeKey === 'quote' && typeof patch.ingredient_id === 'string') {
    await db.select({ id: ingredients.id }).from(ingredients).where(and(eq(ingredients.tenantId, tenantId), eq(ingredients.id, patch.ingredient_id))).for('update')
  }
  return (await quotePriceReplaced(db, tenantId, record)) !== null
}
