import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { z } from 'zod'
import { catalogYieldRatios, recipes } from '../db/schema.js'
import type { CostCache } from './cost-cache.js'
import { type ExpandedLine, expandRecipe, type OnMissing, type RecipeLine } from './recipe-expansion.js'
import { convertUnit, decimalString, loadConversionEdges } from './unit-conversion.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class YieldLossError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'YieldLossError'
  }
}

export const yieldRatioInput = z.object({
  ingredientId: z.string().uuid(),
  // Usable weight out / raw weight in — e.g. 0.9 after peeling. Never
  // above 1 (prep doesn't add weight) or at/below 0.
  ratio: decimalString.refine(
    (value) => new Decimal(value).gt(0) && new Decimal(value).lte(1),
    'ratio must be greater than 0 and at most 1',
  ),
  description: z.object({ zh: z.string().min(1).optional(), en: z.string().min(1).optional() }).optional(),
})
export type YieldRatioInput = z.infer<typeof yieldRatioInput>

export async function registerYieldRatio(db: Database, tenantId: string, input: YieldRatioInput) {
  const parsed = yieldRatioInput.parse(input)
  const [row] = await db
    .insert(catalogYieldRatios)
    .values({
      tenantId,
      ingredientId: parsed.ingredientId,
      ratio: parsed.ratio,
      descriptionZh: parsed.description?.zh,
      descriptionEn: parsed.description?.en,
    })
    .returning()
  if (!row) throw new Error('insert returned no row')
  return row
}

// ingredientId -> ratio string, for every ratio registered for this
// tenant. An ingredient with no row here simply has no trim loss modeled
// — `applyYieldLoss` treats that as a ratio of 1, not an error.
export async function loadYieldRatios(db: Database, tenantId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ ingredientId: catalogYieldRatios.ingredientId, ratio: catalogYieldRatios.ratio })
    .from(catalogYieldRatios)
    .where(eq(catalogYieldRatios.tenantId, tenantId))
  return new Map(rows.map((row) => [row.ingredientId, row.ratio]))
}

// "Ask for yield in plain words: '10 lb bought → 8 lb usable', and show
// the resulting ratio" (item 3.20) — the ingredient page and AI tools take
// two plain quantities, not a pre-divided fraction, since that's how a
// kitchen actually measures trim loss (weigh before, weigh after). Both
// amounts must be in the same unit — converting them first is the
// caller's job (this block has no tenant to look up conversions with).
export function ratioFromQuantities(rawQuantity: string, usableQuantity: string): string {
  decimalString.parse(rawQuantity)
  decimalString.parse(usableQuantity)
  const raw = new Decimal(rawQuantity)
  if (!raw.gt(0)) throw new YieldLossError(`raw (as-bought) quantity must be greater than 0, got "${rawQuantity}"`)
  const usable = new Decimal(usableQuantity)
  if (!usable.gt(0) || usable.gt(raw)) {
    throw new YieldLossError(`usable quantity must be greater than 0 and at most the raw quantity (${rawQuantity}), got "${usableQuantity}"`)
  }
  return usable.dividedBy(raw).toString()
}

// The raw (as-purchased) quantity needed to end up with `usableQuantity`
// after trim loss, given a usable/raw `ratio`. E.g. needing 1000 g of
// peeled daikon at a 0.9 ratio means buying 1000/0.9 ≈ 1111.11 g raw.
export function rawQuantityFor(usableQuantity: string, ratio: string): string {
  decimalString.parse(usableQuantity)
  const ratioValue = new Decimal(ratio)
  if (!ratioValue.gt(0)) throw new YieldLossError(`yield ratio must be greater than 0, got "${ratio}"`)
  return new Decimal(usableQuantity).dividedBy(ratioValue).toString()
}

// Converts a set of usable-quantity lines (e.g. from `expandRecipe` or
// `scaleToYield`) into the raw quantities that must actually be
// purchased/prepped, using this tenant's registered yield ratios.
// Ingredients with no registered ratio pass through unchanged (ratio 1 —
// no loss modeled), but one that *is* registered is always applied, never
// silently skipped in favor of assuming 1:1.
export async function applyYieldLoss(db: Database, tenantId: string, lines: ExpandedLine[], cache?: CostCache): Promise<ExpandedLine[]> {
  const ratios = cache ? await cache.yieldRatios() : await loadYieldRatios(db, tenantId)
  return lines.map((line) => ({
    ...line,
    quantity: rawQuantityFor(line.quantity, ratios.get(line.ingredientId) ?? '1'),
  }))
}

// Rescales 2.2's expansion to an arbitrary target output quantity instead
// of the recipe's own originally recorded yield — e.g. the ingredient
// list for 1000 g of pickled radish even though the recipe is written for
// a 6500 g batch. Pure proportional scaling of `expandRecipe`'s result by
// one constant factor; does not touch yield loss. Compose with
// `applyYieldLoss` separately when the raw purchase quantity is what's
// needed, not just the usable prep quantity.
export async function scaleToYield(
  db: Database,
  tenantId: string,
  recipeId: string,
  targetQuantity: string,
  targetUnit: string,
  onMissing?: OnMissing,
  ownLines?: RecipeLine[],
  cache?: CostCache,
): Promise<ExpandedLine[]> {
  const recipe = cache
    ? await cache.recipe(recipeId)
    : await db
        .select({ yieldQty: recipes.yieldQty, yieldUnit: recipes.yieldUnit })
        .from(recipes)
        .where(and(eq(recipes.tenantId, tenantId), eq(recipes.id, recipeId)))
        .limit(1)
        .then(([row]) => row)
  if (!recipe) throw new YieldLossError(`recipe ${recipeId} not found`)

  const edges = cache ? await cache.conversionEdges() : await loadConversionEdges(db, tenantId)
  const targetInYieldUnit = new Decimal(convertUnit(targetQuantity, targetUnit, recipe.yieldUnit, edges))

  const asDeclared = await expandRecipe(db, tenantId, recipeId, onMissing, ownLines, cache)
  // Multiply before dividing, line by line, rather than precomputing one
  // `target / yieldQty` scale factor and multiplying every line by that.
  // `target / yieldQty` is often a repeating decimal (e.g. 1000/6500) that
  // Decimal.js must truncate; multiplying a truncated factor back out
  // loses the exact cancellation pure algebra would give even when a
  // line's own result is a whole number. `(line * target) / yieldQty`
  // truncates at most once, at the very end, per line.
  return asDeclared.map((line) => ({
    ...line,
    quantity: new Decimal(line.quantity).times(targetInYieldUnit).dividedBy(recipe.yieldQty).toString(),
  }))
}
