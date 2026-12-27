import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { calculateCost, loadPreferredQuote } from '../blocks/cost.js'
import { resolveChannelFee } from '../blocks/channel-fee.js'
import { calculateDishAllergens } from '../blocks/allergens.js'
import { dishChoicesInput } from '../blocks/dish-choices.js'
import { calculateDishCost } from '../blocks/dish-cost.js'
import { listDishOptions } from '../blocks/dish-options.js'
import { calculateDishPrice } from '../blocks/pricing.js'
import { describeAllMissing, type MissingCostInput } from '../blocks/missing.js'
import { salesSummary } from '../blocks/sales.js'
import type { SalesRange } from '../blocks/timezone.js'
import { decimalString } from '../blocks/unit-conversion.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class CalculationBlockError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CalculationBlockError'
  }
}

const costAggregationParams = z.object({
  recipeId: z.string().uuid(),
  targetQuantity: decimalString,
  targetUnit: z.string().min(1),
})

const dishCostParams = z.object({
  dishId: z.string().uuid(),
  // Item 3.37: for this choice; left out, for the default one.
  choices: dishChoicesInput.optional(),
})

const pricePlaceParams = z.object({
  channelId: z.string().uuid().optional(),
  storeId: z.string().uuid().optional(),
  asOf: z.coerce.date().optional(),
})

const channelFeeParams = z.object({
  channelId: z.string().uuid(),
  storeId: z.string().uuid().optional(),
  // The moment to look at, e.g. when an order was placed. Default now.
  asOf: z.coerce.date().optional(),
})

const preferredQuotePriceParams = z.object({
  ingredientId: z.string().uuid(),
})

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')

const salesSummaryParams = z.discriminatedUnion('range', [
  z.object({ range: z.literal('today'), storeId: z.string().uuid().optional() }),
  z.object({ range: z.literal('7d'), storeId: z.string().uuid().optional() }),
  z.object({ range: z.literal('30d'), storeId: z.string().uuid().optional() }),
  z.object({ range: z.literal('custom'), storeId: z.string().uuid().optional(), start: dateOnly, end: dateOnly }),
])

// The Calculation block type (item 2.5): a fixed, named registry of
// executable formulas, each validating its own `params` shape — not a
// general expression language. `plan/plan.md`'s own "over-abstracted
// blocks" warning is why: build the formula DSL once a second real
// metric actually needs one, not speculatively for a registry of one.
//
// Keyed by `block_key` on a `features` row (src/db/features-schema.ts),
// plain text there for the same reason `catalog_fields.type` is — adding
// a kind here is a code change (a new formula IS code, by rule 5: "the
// formula must be displayable", not hidden data), but never a migration.
const calculationBlocks: Record<string, (db: Database, tenantId: string, params: unknown) => Promise<unknown>> = {
  cost_aggregation: async (db, tenantId, params) => {
    const parsed = costAggregationParams.parse(params)
    return calculateCost(db, tenantId, parsed.recipeId, parsed.targetQuantity, parsed.targetUnit)
  },
  // Item 3.29: what one sale of a dish costs. A View, Trigger or Output
  // about dishes uses this, not `cost_aggregation` with a hand-picked
  // quantity — the dish itself knows its portion.
  dish_cost: async (db, tenantId, params) => {
    const parsed = dishCostParams.parse(params)
    return calculateDishCost(db, tenantId, parsed.dishId, { choices: parsed.choices })
  },
  // Item 3.36.
  dish_allergens: async (db, tenantId, params) => {
    const parsed = dishCostParams.parse(params)
    return calculateDishAllergens(db, tenantId, parsed.dishId, parsed.choices)
  },
  // Item 3.37: what one sale sells at, and what can be chosen on it.
  dish_price: async (db, tenantId, params) => {
    const { dishId, ...rest } = dishCostParams.merge(pricePlaceParams).parse(params)
    return calculateDishPrice(db, tenantId, dishId, rest)
  },
  dish_options: async (db, tenantId, params) => {
    const { dishId, ...place } = dishCostParams.omit({ choices: true }).merge(pricePlaceParams).parse(params)
    return listDishOptions(db, tenantId, dishId, place)
  },
  // Item 3.38.
  channel_fee: async (db, tenantId, params) => {
    const { channelId, storeId, asOf } = channelFeeParams.parse(params)
    return resolveChannelFee(db, tenantId, channelId, storeId, asOf)
  },
  // Item 2.8's Condition trigger needs *some* current numeric value to
  // compare against a threshold ("牛腩's cost crossing a threshold"); an
  // ingredient's own cost is its current preferred quote price, already
  // computed by 2.4's cost block for exactly this purpose.
  preferred_quote_price: async (db, tenantId, params) => {
    const parsed = preferredQuotePriceParams.parse(params)
    return loadPreferredQuote(db, tenantId, parsed.ingredientId)
  },
  // Item 3.15's Overview page: orders, items sold and gross sales by
  // channel and by store, for today/7d/30d/a custom range, in each
  // store's own timezone — see `blocks/sales.ts` for why this is a block
  // rather than a query inside the page (rule 10).
  sales_summary: async (db, tenantId, params) => {
    const parsed = salesSummaryParams.parse(params)
    const range: SalesRange =
      parsed.range === 'custom' ? { kind: 'custom', start: parsed.start, end: parsed.end } : { kind: parsed.range }
    return salesSummary(db, tenantId, { storeId: parsed.storeId, range })
  },
}

export async function runCalculationBlock(db: Database, tenantId: string, blockKey: string, params: unknown): Promise<unknown> {
  const block = calculationBlocks[blockKey]
  if (!block) throw new CalculationBlockError(`no calculation block registered for "${blockKey}"`)
  return block(db, tenantId, params)
}

export interface CalculationField {
  value: unknown
  // Why the value is not final, or null if it is.
  incomplete: string | null
}

const incompleteResult = z.object({ complete: z.literal(false), missing: z.array(z.custom<MissingCostInput>()) })

// How a View, Trigger or Output reads one field of a block's result — in
// one place, so none of them can take an incomplete result for a final one
// (item 3.34).
export async function runCalculationField(db: Database, tenantId: string, blockKey: string, params: unknown, field: string): Promise<CalculationField> {
  const result = (await runCalculationBlock(db, tenantId, blockKey, params)) as Record<string, unknown>
  const incomplete = incompleteResult.safeParse(result)
  return { value: result[field], incomplete: incomplete.success ? describeAllMissing(incomplete.data.missing) : null }
}
