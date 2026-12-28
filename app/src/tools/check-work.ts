import { eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { calculateDishAllergens } from '../blocks/allergens.js'
import { calculateDishCost } from '../blocks/dish-cost.js'
import type { DishChoice } from '../blocks/dish-choices.js'
import { listDishOptions } from '../blocks/dish-options.js'
import { describeAllMissing, describeMissing } from '../blocks/missing.js'
import { calculateDishPrice } from '../blocks/pricing.js'
import { businesses } from '../db/business-schema.js'
import { quotes, suppliers } from '../db/schema.js'
import { getNeededAttention } from '../overview/service.js'
import { labelOf, loadEntityNames } from '../entities/names.js'
import { normalizeName } from '../vector/text-match.js'
import { type ToolContext, ToolError } from './execute.js'
import type { ToolDefinition } from './generate.js'
import { requireByNameOrId } from './reference.js'

// Item 3.31: the AI could enter everything and see none of the results.
// Both tools read what the owner's pages read (rule 5: one definition).
// Item 3.37. Shared by every tool that asks about one particular choice.
const CHOICES_PROPERTY = {
  type: 'array',
  description: 'What is chosen, from get_dish_options. Left out: the default choice of every required group.',
  items: {
    type: 'object',
    properties: {
      option: { type: 'string', description: 'The option\'s name (either language) or id' },
      quantity: { type: 'integer', description: 'How many, default 1' },
      for_dish: { type: 'string', description: 'In a combo, the dish in it this is chosen for; only needed if several offer the option' },
    },
    required: ['option'],
  },
}
const CHANNEL_PROPERTY = { type: 'string', description: 'The channel to give prices for (name or id). Left out: the price where a channel has none of its own.' }

export const GET_DISH_COST_TOOL_DEFINITION: ToolDefinition = {
  name: 'get_dish_cost',
  entityTypeKey: 'dish',
  operation: 'read',
  description:
    'What one sale of a dish (or combo) costs now, line by line: ingredient, quantity, quote and supplier used, and what it sells at, for a given choice of options. If something is missing (an amount, a quote, a unit conversion), complete is false: it gives the cost so far and lists what is missing. Call it after entering a dish. 一道菜（或套餐）卖出一份的成本明细和售价，可指定选项；有缺失时标为不完整，给出目前的部分并列出缺什么。',
  inputSchema: {
    type: 'object',
    properties: { dish: { type: 'string', description: 'The dish\'s name (either language) or id' }, choices: CHOICES_PROPERTY, channel: CHANNEL_PROPERTY },
    required: ['dish'],
  },
}

export const GET_DISH_ALLERGENS_TOOL_DEFINITION: ToolDefinition = {
  name: 'get_dish_allergens',
  entityTypeKey: 'dish',
  operation: 'read',
  description:
    'Allergens of a dish, for a given choice of options, and what each option would bring: those worked out from its ingredients (through sub-recipes, naming the ingredient) and those stated by hand, with any difference. It only knows what was entered on each ingredient, so never tell anyone a dish is free of an allergen because it is not listed. 菜品过敏原：由原料推算的、人工声明的，以及两者的差异；没列出不代表不含。',
  inputSchema: {
    type: 'object',
    properties: { dish: { type: 'string', description: 'The dish\'s name (either language) or id' }, choices: CHOICES_PROPERTY },
    required: ['dish'],
  },
}

export const GET_DISH_OPTIONS_TOOL_DEFINITION: ToolDefinition = {
  name: 'get_dish_options',
  entityTypeKey: 'dish',
  operation: 'read',
  description:
    'What can be chosen on a dish or combo (noodle type, add-ons, removals, drinks): each option\'s default, extra cost and extra price. null means not known yet, never free. Call it before giving choices to get_dish_cost. 一道菜或套餐可选的选项，以及每个选项多出的成本和加价；null 表示还不知道，不是免费。',
  inputSchema: {
    type: 'object',
    properties: { dish: { type: 'string', description: 'The dish\'s name (either language) or id' }, channel: CHANNEL_PROPERTY },
    required: ['dish'],
  },
}

export const GET_NEEDED_ATTENTION_TOOL_DEFINITION: ToolDefinition = {
  name: 'get_needed_attention',
  entityTypeKey: '*',
  operation: 'read',
  description:
    'The Home page\'s list of what still needs work: changes waiting for the owner, dishes whose cost is incomplete and why, gaps grouped by cause (one entry per missing quote or amount, with how many dishes it affects; every dish with no recipe at all is one combined entry, not one each — same grouping the page shows), order lines matched to no dish. Call it after entering data to check your own work. 首页「需要处理」的清单，缺口按原因分组，同一页面一致。',
  inputSchema: { type: 'object', properties: {}, required: [] },
}

const dishInput = z.object({
  dish: z.string().min(1),
  channel: z.string().min(1).nullish(),
  choices: z.array(z.object({ option: z.string().min(1), quantity: z.number().int().positive().optional(), for_dish: z.string().min(1).nullish() })).nullish(),
})

const channelOf = async (ctx: ToolContext, channel?: string | null) => (channel ? (await requireByNameOrId(ctx, 'channel', channel)).id : undefined)

// Options are looked up among what this dish offers, since another group
// may well have an option of the same name.
async function resolveChoices(ctx: ToolContext, dishId: string, choices: z.infer<typeof dishInput>['choices']): Promise<DishChoice[] | undefined> {
  if (!choices) return undefined
  const offered = (await listDishOptions(ctx.db, ctx.tenantId, dishId)).flatMap((group) => group.options.map((option) => ({ group, option })))
  const names = await loadEntityNames(ctx.db, ctx.tenantId, 'option', offered.map(({ option }) => option.id))
  const same = (a: string, b: string) => normalizeName(a) === normalizeName(b)
  return choices.map((choice) => {
    const matches = offered.filter(
      ({ group, option }) =>
        (option.id === choice.option || same(option.name, choice.option) || Object.values(names.get(option.id)?.names ?? {}).some((name) => same(name, choice.option))) &&
        (!choice.for_dish || (group.dish !== null && group.dish.split(' / ').concat(group.dish).some((name) => same(name, choice.for_dish!)))),
    )
    if (matches.length === 0) throw new ToolError(`"${choice.option}" is not offered here. Offered: ${[...new Set(offered.map(({ option }) => option.name))].join(', ') || 'nothing'}`)
    if (matches.length > 1) {
      throw new ToolError(`"${choice.option}" is offered in several places; say for_dish or use the id: ${matches.map(({ group, option }) => `${group.dish ?? group.name}: ${option.id}`).join(', ')}`)
    }
    return { optionId: matches[0]!.option.id, quantity: choice.quantity, componentId: matches[0]!.group.componentId }
  })
}

export async function executeGetDishOptions(ctx: ToolContext, input: Record<string, unknown>) {
  const { dish: reference, channel } = dishInput.omit({ choices: true }).parse(input)
  const dish = await requireByNameOrId(ctx, 'dish', reference)
  const groups = await listDishOptions(ctx.db, ctx.tenantId, dish.id, { channelId: await channelOf(ctx, channel) })
  return {
    dish: dish.label,
    groups: groups.map(({ options, ...group }) => ({ ...group, options: options.map((option) => ({ ...option, missing: option.missing.map(describeMissing) })) })),
  }
}

export async function executeGetDishCost(ctx: ToolContext, input: Record<string, unknown>) {
  const { dish: reference, channel, choices: named } = dishInput.parse(input)
  const dish = await requireByNameOrId(ctx, 'dish', reference)
  const choices = await resolveChoices(ctx, dish.id, named)
  const cost = await calculateDishCost(ctx.db, ctx.tenantId, dish.id, { choices })
  const price = await calculateDishPrice(ctx.db, ctx.tenantId, dish.id, { choices, channelId: await channelOf(ctx, channel) })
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
  const { missing, totalCost, costSoFar, selected, ...rest } = cost
  return {
    dish: dish.label,
    ...rest,
    ...(cost.complete
      ? { totalCost }
      : { costSoFar, note: 'Incomplete: the real cost is higher or equal, or not known at all if costSoFar is null. Never report costSoFar as the cost of the dish.', missing: missing.map(describeMissing) }),
    currency: business?.currency,
    price: { dish: price.dishPrice, total: price.totalPrice, ...(price.complete ? {} : { missing: price.missing.map(describeMissing) }) },
    options: price.options.map((option) => ({ name: option.name, quantity: option.quantity, extraPrice: option.unitPrice })),
    lines: cost.lines.map((line) => ({ ...line, supplier: line.quoteId ? supplierByQuote.get(line.quoteId) : undefined })),
  }
}

export async function executeGetDishAllergens(ctx: ToolContext, input: Record<string, unknown>) {
  const { dish: reference, choices } = dishInput.omit({ channel: true }).parse(input)
  const dish = await requireByNameOrId(ctx, 'dish', reference)
  return { dish: dish.label, ...(await calculateDishAllergens(ctx.db, ctx.tenantId, dish.id, await resolveChoices(ctx, dish.id, choices))) }
}

// Item 3.43: the same grouping the Home page shows (rule 5) — one cause
// per gap, with how many dishes it affects, rather than one entry per
// dish repeating the same dozen causes.
export async function executeGetNeededAttention(ctx: ToolContext) {
  const needed = await getNeededAttention(ctx.db, ctx.tenantId)
  const named = (row: { nameZh: string | null; nameEn: string | null }) => labelOf({ name_zh: row.nameZh ?? '', name_en: row.nameEn ?? '' })
  const incomplete = needed.dishCosts.filter((dish) => !dish.complete)
  return {
    pendingChanges: needed.pendingChanges,
    dishesWithIncompleteCost: incomplete.map((dish) => ({
      id: dish.id,
      name: named(dish),
      reason: dish.missing.length > 0 ? describeAllMissing(dish.missing) : dish.error,
    })),
    gaps: needed.gaps.map((gap) =>
      gap.kind === 'no_recipe'
        ? { kind: gap.kind, id: null, name: null, reason: `${gap.affectedDishIds.length} dishes have no recipe yet`, affectedDishes: gap.affectedDishIds.length }
        : { kind: gap.kind, id: gap.id, name: gap.name, reason: describeMissing(gap), affectedDishes: gap.affectedDishIds.length },
    ),
    unmatchedOrderLines: needed.unmatchedOrderLines,
  }
}
