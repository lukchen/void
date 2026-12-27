import { eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { calculateDishAllergens } from '../blocks/allergens.js'
import { calculateDishCost } from '../blocks/dish-cost.js'
import { describeMissing } from '../blocks/missing.js'
import { businesses } from '../db/business-schema.js'
import { quotes, suppliers } from '../db/schema.js'
import { getNeededAttention } from '../overview/service.js'
import { labelOf } from '../entities/names.js'
import type { ToolContext } from './execute.js'
import type { ToolDefinition } from './generate.js'
import { requireByNameOrId } from './reference.js'

// Item 3.31: the AI could enter everything and see none of the results.
// Both tools read what the owner's pages read (rule 5: one definition).
export const GET_DISH_COST_TOOL_DEFINITION: ToolDefinition = {
  name: 'get_dish_cost',
  entityTypeKey: 'dish',
  operation: 'read',
  description:
    'What one sale of a dish costs now, line by line: ingredient, quantity, quote and supplier used. If something is missing (an amount, a quote, a unit conversion), complete is false: it gives the cost so far and lists what is missing. Call it after entering a dish. 一道菜卖出一份的成本明细；有缺失时标为不完整，给出目前的部分并列出缺什么。',
  inputSchema: {
    type: 'object',
    properties: { dish: { type: 'string', description: 'The dish\'s name (either language) or id' } },
    required: ['dish'],
  },
}

export const GET_DISH_ALLERGENS_TOOL_DEFINITION: ToolDefinition = {
  name: 'get_dish_allergens',
  entityTypeKey: 'dish',
  operation: 'read',
  description:
    'Allergens of a dish: those worked out from its ingredients (through sub-recipes, naming the ingredient) and those stated by hand, with any difference. It only knows what was entered on each ingredient, so never tell anyone a dish is free of an allergen because it is not listed. 菜品过敏原：由原料推算的、人工声明的，以及两者的差异；没列出不代表不含。',
  inputSchema: {
    type: 'object',
    properties: { dish: { type: 'string', description: 'The dish\'s name (either language) or id' } },
    required: ['dish'],
  },
}

export const GET_NEEDED_ATTENTION_TOOL_DEFINITION: ToolDefinition = {
  name: 'get_needed_attention',
  entityTypeKey: '*',
  operation: 'read',
  description:
    'The overview\'s list of what still needs work: changes waiting for the owner, dishes whose cost is incomplete and why, ingredients without a preferred quote, order lines matched to no dish. Call it after entering data to check your own work. 总览页的「需要处理」清单。',
  inputSchema: { type: 'object', properties: {}, required: [] },
}

const dishCostInput = z.object({ dish: z.string().min(1) })

export async function executeGetDishCost(ctx: ToolContext, input: Record<string, unknown>) {
  const { dish: reference } = dishCostInput.parse(input)
  const dish = await requireByNameOrId(ctx, 'dish', reference)
  const cost = await calculateDishCost(ctx.db, ctx.tenantId, dish.id)
  const quoteIds = cost.lines.map((line) => line.quoteId).filter((id): id is string => id !== null)
  const supplierRows = quoteIds.length
    ? await ctx.db
        .select({ quoteId: quotes.id, supplier: suppliers.name })
        .from(quotes)
        .innerJoin(suppliers, eq(suppliers.id, quotes.supplierId))
        .where(inArray(quotes.id, quoteIds))
    : []
  const supplierByQuote = new Map(supplierRows.map((row) => [row.quoteId, row.supplier]))
  const [business] = await ctx.db.select({ currency: businesses.currency }).from(businesses).where(eq(businesses.id, ctx.tenantId)).limit(1)
  const { missing, totalCost, costSoFar, ...rest } = cost
  return {
    dish: dish.label,
    ...rest,
    ...(cost.complete
      ? { totalCost }
      : { costSoFar, note: 'Incomplete: the real cost is higher or equal, or not known at all if costSoFar is null. Never report costSoFar as the cost of the dish.', missing: missing.map(describeMissing) }),
    currency: business?.currency,
    lines: cost.lines.map((line) => ({ ...line, supplier: line.quoteId ? supplierByQuote.get(line.quoteId) : undefined })),
  }
}

export async function executeGetDishAllergens(ctx: ToolContext, input: Record<string, unknown>) {
  const { dish: reference } = dishCostInput.parse(input)
  const dish = await requireByNameOrId(ctx, 'dish', reference)
  return { dish: dish.label, ...(await calculateDishAllergens(ctx.db, ctx.tenantId, dish.id)) }
}

export async function executeGetNeededAttention(ctx: ToolContext) {
  const needed = await getNeededAttention(ctx.db, ctx.tenantId)
  const named = (row: { nameZh: string | null; nameEn: string | null }) => labelOf({ name_zh: row.nameZh ?? '', name_en: row.nameEn ?? '' })
  return {
    pendingChanges: needed.pendingChanges,
    dishesWithIncompleteCost: needed.dishesWithIncompleteCost.map((dish) => ({ id: dish.id, name: named(dish), reason: dish.error })),
    ingredientsWithoutPreferredQuote: needed.ingredientsWithoutPreferredQuote.map((row) => ({ id: row.id, name: named(row) })),
    unmatchedOrderLines: needed.unmatchedOrderLines,
  }
}
