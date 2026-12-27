import { eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { calculateDishCost } from '../blocks/dish-cost.js'
import { CostAggregationError } from '../blocks/cost.js'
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
    'What one sale of a dish costs now, line by line: ingredient, quantity, quote and supplier used. If it cannot be computed, lists everything that is missing. Call it after entering a dish. 一道菜卖出一份的成本明细；算不出来时列出缺什么。',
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
    'The overview\'s list of what still needs work: changes waiting for the owner, dishes whose cost cannot be computed and why, ingredients without a preferred quote, order lines matched to no dish. Call it after entering data to check your own work. 总览页的「需要处理」清单。',
  inputSchema: { type: 'object', properties: {}, required: [] },
}

const dishCostInput = z.object({ dish: z.string().min(1) })

export async function executeGetDishCost(ctx: ToolContext, input: Record<string, unknown>) {
  const { dish: reference } = dishCostInput.parse(input)
  const dish = await requireByNameOrId(ctx, 'dish', reference)
  try {
    const cost = await calculateDishCost(ctx.db, ctx.tenantId, dish.id)
    const quoteIds = cost.lines.map((line) => line.quoteId)
    const supplierRows = quoteIds.length
      ? await ctx.db
          .select({ quoteId: quotes.id, supplier: suppliers.name })
          .from(quotes)
          .innerJoin(suppliers, eq(suppliers.id, quotes.supplierId))
          .where(inArray(quotes.id, quoteIds))
      : []
    const supplierByQuote = new Map(supplierRows.map((row) => [row.quoteId, row.supplier]))
    const [business] = await ctx.db.select({ currency: businesses.currency }).from(businesses).where(eq(businesses.id, ctx.tenantId)).limit(1)
    return {
      dish: dish.label,
      computable: true,
      totalCost: cost.totalCost,
      currency: business?.currency,
      portion: cost.portion,
      lines: cost.lines.map((line) => ({ ...line, supplier: supplierByQuote.get(line.quoteId) })),
    }
  } catch (error) {
    if (!(error instanceof CostAggregationError)) throw error
    return { dish: dish.label, computable: false, reason: error.message, missing: error.missing }
  }
}

export async function executeGetNeededAttention(ctx: ToolContext) {
  const needed = await getNeededAttention(ctx.db, ctx.tenantId)
  const named = (row: { nameZh: string | null; nameEn: string | null }) => labelOf({ name_zh: row.nameZh ?? '', name_en: row.nameEn ?? '' })
  return {
    pendingChanges: needed.pendingChanges,
    dishesWithoutComputableCost: needed.dishesWithUncomputableCost.map((dish) => ({ id: dish.id, name: named(dish), reason: dish.error })),
    ingredientsWithoutPreferredQuote: needed.ingredientsWithoutPreferredQuote.map((row) => ({ id: row.id, name: named(row) })),
    unmatchedOrderLines: needed.unmatchedOrderLines,
  }
}
