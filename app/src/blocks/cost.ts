import { and, desc, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { ingredients, quotes, recipes } from '../db/schema.js'
import { loadEntityNames } from '../entities/names.js'
import { describeAllMissing, type MissingCostInput } from './missing.js'
import type { DishPart } from './dish-choices.js'
import type { ExpandedLine, OnMissing, RecipeLine } from './recipe-expansion.js'
import { convertUnit, loadConversionEdges, UnitConversionError } from './unit-conversion.js'
import { applyYieldLoss, scaleToYield } from './yield-loss.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class CostAggregationError extends Error {
  constructor(public readonly missing: MissingCostInput[]) {
    super(describeAllMissing(missing))
    this.name = 'CostAggregationError'
  }
}

export interface CostLine {
  ingredientId: string
  ingredientName: string
  quantity: string
  unit: string
  // Null: this ingredient is marked as costing nothing.
  quoteId: string | null
  quoteUnit: string
  pricePerUnit: string
  lineCost: string
}

// Item 3.34: a cost with something missing is still worth seeing, but must
// never pass for the real one. `totalCost` exists only when nothing is
// missing — anything reading it by name (a View, a Trigger, an Output)
// gets null, not a number that is too low. `costSoFar` is what the known
// lines add up to: a lower bound.
export interface CostResult {
  complete: boolean
  totalCost: string | null
  costSoFar: string | null
  // Everything that is missing, not just the first thing hit.
  missing: MissingCostInput[]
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
export async function findPreferredQuote(db: Database, tenantId: string, ingredientId: string): Promise<(CurrentPrice & { quotedAt: Date | null }) | undefined> {
  const [row] = await db
    .select({ id: quotes.id, unit: quotes.unit, pricePerUnit: quotes.pricePerUnit, quotedAt: quotes.quotedAt })
    .from(quotes)
    .where(and(eq(quotes.tenantId, tenantId), eq(quotes.ingredientId, ingredientId), eq(quotes.preferred, true)))
    // A quote of unknown date never beats a dated one (item 3.35); between
    // two undated ones, the later entered.
    .orderBy(sql`${quotes.quotedAt} desc nulls last`, desc(quotes.createdAt))
    .limit(1)
  return row
}

interface CurrentPrice {
  // Null when the price is not from a quote: the ingredient costs nothing.
  id: string | null
  unit: string
  pricePerUnit: string
}

// ingredient id -> its base unit, for those marked as costing nothing.
async function loadFreeIngredients(db: Database, tenantId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: ingredients.id, baseUnit: ingredients.baseUnit })
    .from(ingredients)
    .where(and(eq(ingredients.tenantId, tenantId), eq(ingredients.costsNothing, true)))
  return new Map(rows.map((row) => [row.id, row.baseUnit]))
}

// The one rule for what an ingredient costs now (rule 5): nothing, if it
// is marked so — whatever quotes it has — else its preferred quote.
async function findCurrentPrice(db: Database, tenantId: string, ingredientId: string, free: Map<string, string>): Promise<CurrentPrice | undefined> {
  const freeUnit = free.get(ingredientId)
  return freeUnit === undefined ? findPreferredQuote(db, tenantId, ingredientId) : { id: null, unit: freeUnit, pricePerUnit: '0' }
}

export async function loadPreferredQuote(db: Database, tenantId: string, ingredientId: string): Promise<CurrentPrice> {
  const price = await findCurrentPrice(db, tenantId, ingredientId, await loadFreeIngredients(db, tenantId))
  if (price) return price
  const name = (await loadEntityNames(db, tenantId, 'ingredient', [ingredientId])).get(ingredientId)?.label
  throw new CostAggregationError([{ kind: 'quote', entityTypeKey: 'ingredient', id: ingredientId, name: name || ingredientId }])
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
//
// What is missing never throws: the known part comes back marked
// incomplete (see CostResult).
export async function calculateCost(
  db: Database,
  tenantId: string,
  recipeId: string,
  targetQuantity: string,
  targetUnit: string,
): Promise<CostResult> {
  return costOf(db, tenantId, (report) => scaleToYield(db, tenantId, recipeId, targetQuantity, targetUnit, report))
}

// The same for everything one sale of a dish is made of (items 3.36, 3.37).
// `alreadyMissing` is what was found missing while working that out.
export async function calculatePartsCost(db: Database, tenantId: string, parts: DishPart[], alreadyMissing: MissingCostInput[] = []): Promise<CostResult> {
  return costOf(db, tenantId, async (report) => {
    alreadyMissing.forEach(report)
    const lines = new Map<string, ExpandedLine>()
    for (const part of parts) {
      if (part.quantity === null || part.unit === null) continue
      const expanded = part.recipeId
        ? await recipePart(db, tenantId, part.recipeId, part.quantity, part.unit, report, part.lines)
        : [{ ingredientId: part.ingredientId!, quantity: part.quantity, unit: part.unit }]
      // Noodles in two dishes of a combo are one line of noodles.
      for (const line of expanded) {
        const key = `${line.ingredientId} ${line.unit}`
        const same = lines.get(key)
        lines.set(key, same ? { ...same, quantity: new Decimal(same.quantity).plus(line.quantity).toString() } : line)
      }
    }
    return [...lines.values()]
  })
}

async function recipePart(db: Database, tenantId: string, recipeId: string, quantity: string, unit: string, report: OnMissing, lines?: RecipeLine[]): Promise<ExpandedLine[]> {
  const [recipe] = await db.select({ yieldUnit: recipes.yieldUnit }).from(recipes).where(and(eq(recipes.tenantId, tenantId), eq(recipes.id, recipeId)))
  try {
    if (recipe) convertUnit(quantity, unit, recipe.yieldUnit, await loadConversionEdges(db, tenantId))
  } catch (error) {
    if (!(error instanceof UnitConversionError)) throw error
    const name = (await loadEntityNames(db, tenantId, 'recipe', [recipeId])).get(recipeId)?.label || recipeId
    report({ kind: 'conversion', entityTypeKey: 'recipe', id: recipeId, name, fromUnit: unit, toUnit: recipe!.yieldUnit })
    return []
  }
  return scaleToYield(db, tenantId, recipeId, quantity, unit, report, lines)
}

async function costOf(db: Database, tenantId: string, usableLines: (report: OnMissing) => Promise<ExpandedLine[]>): Promise<CostResult> {
  const free = await loadFreeIngredients(db, tenantId)
  // Keyed so a sub-recipe used twice reports each gap once.
  const missing = new Map<string, MissingCostInput>()
  const report = (issue: MissingCostInput) => {
    // How much water is used cannot matter if water costs nothing.
    if (!free.has(issue.id)) missing.set(JSON.stringify(issue), issue)
  }
  const raw = await applyYieldLoss(db, tenantId, await usableLines(report))
  const edges = await loadConversionEdges(db, tenantId)

  const names = await loadEntityNames(db, tenantId, 'ingredient', raw.map((line) => line.ingredientId))

  const lines: CostLine[] = []
  let total = new Decimal(0)
  for (const line of raw) {
    const about = { entityTypeKey: 'ingredient' as const, id: line.ingredientId, name: names.get(line.ingredientId)?.label || line.ingredientId }
    const quote = await findCurrentPrice(db, tenantId, line.ingredientId, free)
    if (!quote) {
      report({ kind: 'quote', ...about })
      continue
    }
    let quantityInQuoteUnit: string
    try {
      quantityInQuoteUnit = convertUnit(line.quantity, line.unit, quote.unit, edges, line.ingredientId)
    } catch (error) {
      if (!(error instanceof UnitConversionError)) throw error
      report({ kind: 'conversion', ...about, fromUnit: line.unit, toUnit: quote.unit })
      continue
    }
    const lineCost = new Decimal(quantityInQuoteUnit).times(quote.pricePerUnit)
    total = total.plus(lineCost)
    lines.push({
      ingredientId: line.ingredientId,
      ingredientName: about.name,
      quantity: line.quantity,
      unit: line.unit,
      quoteId: quote.id,
      quoteUnit: quote.unit,
      pricePerUnit: quote.pricePerUnit,
      lineCost: lineCost.toString(),
    })
  }

  const complete = missing.size === 0
  // Null rather than 0 when nothing at all is known yet.
  const costSoFar = complete || lines.length > 0 ? total.toString() : null
  return { complete, totalCost: complete ? costSoFar : null, costSoFar, missing: [...missing.values()], lines }
}
