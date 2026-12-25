import { and, desc, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { quotes } from '../db/schema.js'
import { convertUnit, loadConversionEdges } from './unit-conversion.js'
import { applyYieldLoss, scaleToYield } from './yield-loss.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class CostAggregationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CostAggregationError'
  }
}

export interface CostLine {
  ingredientId: string
  quantity: string
  unit: string
  quoteId: string
  quoteUnit: string
  pricePerUnit: string
  lineCost: string
}

export interface CostResult {
  totalCost: string
  lines: CostLine[]
}

// The ingredient's *current* preferred quote — core-schema.ts's own
// comment on `quotes` says the current price is "the newest `preferred`
// quote", not something a DB constraint enforces (quotes is append-only;
// nothing flips an older row's `preferred` to false). So this orders by
// `quotedAt` rather than assuming at most one `preferred` row exists.
//
// Exported for the Calculation block registry's `preferred_quote_price`
// (item 2.8, src/features/calculation.ts) — a Condition trigger watching
// "this ingredient's cost crossing a threshold" reads the same current
// price this already computes, rather than a second lookup.
export async function loadPreferredQuote(db: Database, tenantId: string, ingredientId: string) {
  const [row] = await db
    .select({ id: quotes.id, unit: quotes.unit, pricePerUnit: quotes.pricePerUnit })
    .from(quotes)
    .where(and(eq(quotes.tenantId, tenantId), eq(quotes.ingredientId, ingredientId), eq(quotes.preferred, true)))
    .orderBy(desc(quotes.quotedAt))
    .limit(1)
  if (!row) throw new CostAggregationError(`no preferred quote for ingredient ${ingredientId}`)
  return row
}

// The current cost of making `targetQuantity` `targetUnit` of `recipeId`,
// from each ingredient's current preferred quote (1.3) — composes
// 2.1-2.3 rather than recomputing any of them: scales the recipe to the
// requested quantity and applies registered yield-loss ratios (2.3,
// which itself calls 2.2's recipe expansion) to get the raw quantity that
// must actually be purchased, then converts each ingredient's raw
// quantity into its quote's own unit (2.1) before multiplying by that
// quote's price.
//
// Always reads *current* quotes — never call this to recompute or
// "refresh" a cost already recorded on a past order. Rule 6 says that
// value is a snapshot taken at order time and must never change just
// because a supplier's price changed since. This block has no pathway
// into `orders` at all; keep it that way rather than wiring it in there
// later out of habit.
//
// The formula is inspectable (rule 5): `lines` names exactly which quote,
// which quantity and which conversion produced each ingredient's cost,
// not just the total.
export async function calculateCost(
  db: Database,
  tenantId: string,
  recipeId: string,
  targetQuantity: string,
  targetUnit: string,
): Promise<CostResult> {
  const usable = await scaleToYield(db, tenantId, recipeId, targetQuantity, targetUnit)
  const raw = await applyYieldLoss(db, tenantId, usable)
  const edges = await loadConversionEdges(db, tenantId)

  const lines: CostLine[] = []
  let total = new Decimal(0)
  for (const line of raw) {
    const quote = await loadPreferredQuote(db, tenantId, line.ingredientId)
    const quantityInQuoteUnit = convertUnit(line.quantity, line.unit, quote.unit, edges, line.ingredientId)
    const lineCost = new Decimal(quantityInQuoteUnit).times(quote.pricePerUnit)
    total = total.plus(lineCost)
    lines.push({
      ingredientId: line.ingredientId,
      quantity: line.quantity,
      unit: line.unit,
      quoteId: quote.id,
      quoteUnit: quote.unit,
      pricePerUnit: quote.pricePerUnit,
      lineCost: lineCost.toString(),
    })
  }

  return { totalCost: total.toString(), lines }
}
