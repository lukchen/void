import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { z } from 'zod'
import { dishComponents, dishes, dishOptionGroups, ingredients, optionChanges, optionGroups, options, recipes } from '../db/schema.js'
import { groupBy, labelOf, loadEntityNames } from '../entities/names.js'
import type { CostCache } from './cost-cache.js'
import type { MissingCostInput } from './missing.js'
import { loadRecipeLines, type RecipeLine } from './recipe-expansion.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class DishCostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DishCostError'
  }
}

// A choice this dish does not allow: the caller's mistake, unlike a
// choice nobody has made yet, which is reported as missing.
export class DishChoiceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DishChoiceError'
  }
}

const dishChoice = z.object({
  optionId: z.string().uuid(),
  // How many of it, default 1.
  quantity: z.number().int().positive().optional(),
  // Within a combo: the `dish_component` it is chosen for.
  componentId: z.string().uuid().nullish(),
})
export const dishChoicesInput = z.array(dishChoice).max(100)
export type DishChoice = z.infer<typeof dishChoice>

export type OptionChange = typeof optionChanges.$inferSelect

export interface DishOption {
  id: string
  name: string
  isDefault: boolean
  paused: boolean
  changes: OptionChange[]
}

export interface DishOptionGroup {
  id: string
  name: string
  min: number
  // Null: no limit.
  max: number | null
  allowRepeat: boolean
  options: DishOption[]
}

// Something one sale is made of. `quantity` null: not known, and already
// reported as missing; it still counts for allergens. `lines` replaces the
// recipe's own lines where a choice changed them.
export type DishPart = { quantity: string | null; unit: string | null } & (
  | { recipeId: string; lines?: RecipeLine[]; ingredientId?: undefined }
  | { ingredientId: string; recipeId?: undefined; lines?: undefined }
)

export interface SelectedOption {
  optionId: string
  optionGroupId: string
  name: string
  // For the whole dish: two bowls in a combo take two of each.
  quantity: string
  componentId: string | null
  isDefault: boolean
  // Puts something in, so it is not free just because no price is entered.
  addsSomething: boolean
}

export interface DishComposition {
  portion: { quantity: string; unit: string } | null
  parts: DishPart[]
  selected: SelectedOption[]
  missing: MissingCostInput[]
  // Every dish in it, itself first: their stated allergens count.
  dishIds: string[]
}

const nameOf = (row: { id: string; nameZh: string | null; nameEn: string | null }) => labelOf({ name_zh: row.nameZh ?? '', name_en: row.nameEn ?? '' }) || row.id
export const addsSomething = (change: OptionChange) => Boolean(change.addIngredientId ?? change.addRecipeId ?? change.addDishId)
const removesSomething = (change: OptionChange) => Boolean(change.removeIngredientId ?? change.removeRecipeId)

export async function loadOptionChanges(db: Database, tenantId: string, optionIds: string[]): Promise<Map<string, OptionChange[]>> {
  if (optionIds.length === 0) return new Map()
  const rows = await db
    .select()
    .from(optionChanges)
    .where(and(eq(optionChanges.tenantId, tenantId), inArray(optionChanges.optionId, optionIds)))
    .orderBy(asc(optionChanges.createdAt), asc(optionChanges.id))
  return groupBy(rows, (row) => row.optionId)
}

export async function loadOptionGroups(db: Database, tenantId: string, dishId: string, cache?: CostCache): Promise<DishOptionGroup[]> {
  const rows = await db
    .select({ group: optionGroups, option: options })
    .from(dishOptionGroups)
    .innerJoin(optionGroups, and(eq(optionGroups.id, dishOptionGroups.optionGroupId), eq(optionGroups.tenantId, tenantId)))
    .leftJoin(options, and(eq(options.optionGroupId, optionGroups.id), eq(options.tenantId, tenantId)))
    .where(and(eq(dishOptionGroups.tenantId, tenantId), eq(dishOptionGroups.dishId, dishId)))
    // What must be chosen first, and each group's default first. Rows entered
    // together share a time, so names decide between them.
    .orderBy(
      sql`${optionGroups.minChoices} = 0`,
      asc(dishOptionGroups.createdAt),
      asc(optionGroups.nameZh),
      asc(optionGroups.nameEn),
      asc(optionGroups.id),
      desc(options.isDefault),
      asc(options.createdAt),
      asc(options.nameZh),
      asc(options.nameEn),
      asc(options.id),
    )
  const optionIds = rows.flatMap((row) => (row.option ? [row.option.id] : []))
  // Item 3.52: several dishes often share one option group (e.g. "no
  // onion" on every noodle dish) — caching by dishId alone still re-reads
  // this group's own option_changes once per dish that shares it, so it's
  // cached by option id here instead, shared across every dish's call.
  const changes = cache ? await cache.optionChanges(optionIds) : await loadOptionChanges(db, tenantId, optionIds)
  return [...groupBy(rows, (row) => row.group.id).values()].map((groupRows) => {
    const { group } = groupRows[0]!
    return {
      id: group.id,
      name: nameOf(group),
      min: Number(group.minChoices),
      max: group.maxChoices === null ? null : Number(group.maxChoices),
      allowRepeat: group.allowRepeat,
      options: groupRows.flatMap(({ option }) =>
        option ? [{ id: option.id, name: nameOf(option), isDefault: option.isDefault, paused: option.paused, changes: changes.get(option.id) ?? [] }] : [],
      ),
    }
  })
}

export async function loadComponents(db: Database, tenantId: string, dishId: string) {
  return db
    .select({ id: dishComponents.id, dishId: dishComponents.componentDishId, quantity: dishComponents.quantity })
    .from(dishComponents)
    .where(and(eq(dishComponents.tenantId, tenantId), eq(dishComponents.dishId, dishId)))
    .orderBy(asc(dishComponents.createdAt), asc(dishComponents.id))
}

interface Picked {
  group: DishOptionGroup
  option: DishOption
  quantity: number
}

// What a group stands at when nothing is chosen from it: nothing if it may
// be left out, else its default, as often as is required. Null: it says
// too little to tell.
export function defaultOf(group: DishOptionGroup): Picked[] | null {
  if (group.min === 0) return []
  const defaults = group.options.filter((option) => option.isDefault && !option.paused)
  if (defaults.length === 1 && (group.min === 1 || group.allowRepeat)) return [{ group, option: defaults[0]!, quantity: group.min }]
  if (defaults.length >= group.min && (group.max === null || defaults.length <= group.max)) return defaults.map((option) => ({ group, option, quantity: 1 }))
  return null
}

function pick(groups: DishOptionGroup[], choices: DishChoice[], missing: MissingCostInput[]): Picked[] {
  const picked: Picked[] = []
  const known = new Set(groups.flatMap((group) => group.options.map((option) => option.id)))
  const stray = choices.find((choice) => !known.has(choice.optionId))
  if (stray) throw new DishChoiceError(`option ${stray.optionId} is not offered on this dish`)

  for (const group of groups) {
    const chosen: Picked[] = group.options.flatMap((option) => {
      const quantity = choices.filter((choice) => choice.optionId === option.id).reduce((sum, choice) => sum + (choice.quantity ?? 1), 0)
      return quantity > 0 ? [{ group, option, quantity }] : []
    })
    if (chosen.length === 0) {
      const fallback = defaultOf(group)
      if (fallback) picked.push(...fallback)
      else missing.push({ kind: 'choice', entityTypeKey: 'option_group', id: group.id, name: group.name })
      continue
    }
    const paused = chosen.find(({ option }) => option.paused)
    if (paused) throw new DishChoiceError(`${paused.option.name} is not offered right now`)
    const twice = chosen.find(({ quantity }) => quantity > 1)
    if (twice && !group.allowRepeat) throw new DishChoiceError(`${twice.option.name} can only be taken once`)
    const count = chosen.reduce((sum, { quantity }) => sum + quantity, 0)
    if (count < group.min) throw new DishChoiceError(`${group.name} needs ${group.min} choices, got ${count}`)
    if (group.max !== null && count > group.max) throw new DishChoiceError(`${group.name} allows at most ${group.max} choices, got ${count}`)
    picked.push(...chosen)
  }
  return picked
}

interface AppliedChanges {
  // The lines after the changes, and the ones they took out or replaced.
  lines: RecipeLine[]
  removed: RecipeLine[]
  replacements: RecipeLine[]
  // Put in on top, for one sale.
  added: Array<{ change: OptionChange; quantity: string | null; unit: string | null }>
  missing: MissingCostInput[]
}

// Only the recipe's own lines can be taken out: what is cooked into a soup
// by the pot stays in it. Taking out what is not there changes nothing;
// swapping it is a mistake somewhere, and is reported.
export function applyChanges(lines: RecipeLine[], picked: Array<Pick<Picked, 'option' | 'quantity'>>): AppliedChanges {
  const result: AppliedChanges = { lines: [], removed: [], replacements: [], added: [], missing: [] }
  const outcome = new Map<RecipeLine, RecipeLine | null>()
  const all = picked.flatMap(({ option, quantity }) => option.changes.map((change) => ({ change, option, quantity })))
  // Swaps before removals, whatever order they were chosen in.
  for (const { change, option, quantity } of [...all.filter((c) => addsSomething(c.change)), ...all.filter((c) => !addsSomething(c.change))]) {
    const about = { entityTypeKey: 'option' as const, id: option.id, name: option.name }
    const targets = lines.filter(
      (line) => !outcome.has(line) && (change.removeIngredientId ? line.ingredientId === change.removeIngredientId : change.removeRecipeId !== null && line.subRecipeId === change.removeRecipeId),
    )
    const sameAmount = removesSomething(change) && change.quantity === null && !change.addDishId && addsSomething(change)
    if (removesSomething(change) && addsSomething(change) && targets.length === 0) result.missing.push({ kind: 'swap', ...about })
    for (const line of targets) outcome.set(line, sameAmount ? { ...line, ingredientId: change.addIngredientId, subRecipeId: change.addRecipeId } : null)
    if (!addsSomething(change) || (sameAmount && targets.length > 0)) continue

    const amount = change.quantity ?? (change.addDishId ? '1' : null)
    if (amount === null && !sameAmount) result.missing.push({ kind: 'option_amount', ...about })
    result.added.push({ change, quantity: amount === null ? null : new Decimal(amount).times(quantity).toString(), unit: change.unit })
  }
  for (const line of lines) {
    const after = outcome.get(line)
    if (after === undefined) result.lines.push(line)
    else {
      result.removed.push(line)
      if (after) {
        result.lines.push(after)
        result.replacements.push(after)
      }
    }
  }
  return result
}

const times = (quantity: string | null, factor: Decimal) => (quantity === null ? null : factor.eq(1) ? quantity : new Decimal(quantity).times(factor).toString())

interface DishBase {
  row: { recipeId: string | null; ingredientId: string | null }
  portion: { quantity: string; unit: string } | null
  lines: RecipeLine[]
}

export async function loadDishBase(db: Database, tenantId: string, dishId: string, override: { quantity?: string; unit?: string } = {}, cache?: CostCache): Promise<DishBase> {
  const dish = cache
    ? await cache.dishBaseRow(dishId)
    : await db
        .select({
          recipeId: dishes.recipeId,
          ingredientId: dishes.ingredientId,
          quantity: dishes.recipeQuantity,
          unit: dishes.recipeUnit,
          yieldUnit: recipes.yieldUnit,
          baseUnit: ingredients.baseUnit,
        })
        .from(dishes)
        .leftJoin(recipes, and(eq(recipes.id, dishes.recipeId), eq(recipes.tenantId, dishes.tenantId)))
        .leftJoin(ingredients, and(eq(ingredients.id, dishes.ingredientId), eq(ingredients.tenantId, dishes.tenantId)))
        .where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, dishId)))
        .limit(1)
        .then(([row]) => row)
  if (!dish) throw new DishCostError('no such dish')
  const defaultUnit = dish.yieldUnit ?? dish.baseUnit
  const portion = defaultUnit ? { quantity: override.quantity ?? dish.quantity, unit: override.unit ?? dish.unit ?? defaultUnit } : null
  const lines = dish.recipeId
    ? await loadRecipeLines(db, tenantId, dish.recipeId, cache)
    : dish.ingredientId && portion
      ? [{ ingredientId: dish.ingredientId, subRecipeId: null, ...portion, quantityNote: null }]
      : []
  return { row: dish, portion, lines }
}

// One sale's share of some of the dish's own lines.
export function partsFromLines(base: DishBase, lines: RecipeLine[], factor = new Decimal(1)): DishPart[] {
  if (!base.portion) return []
  if (base.row.recipeId) return [{ recipeId: base.row.recipeId, quantity: times(base.portion.quantity, factor), unit: base.portion.unit, ...(lines === base.lines ? {} : { lines }) }]
  return lines.map((line) => {
    const amount = { quantity: times(line.quantity, factor), unit: line.unit }
    return line.ingredientId ? { ingredientId: line.ingredientId, ...amount } : { recipeId: line.subRecipeId!, ...amount }
  })
}

export async function partsFromAdded(
  db: Database,
  tenantId: string,
  added: AppliedChanges['added'],
  factor = new Decimal(1),
  path: string[] = [],
  cache?: CostCache,
): Promise<{ parts: DishPart[]; missing: MissingCostInput[]; dishIds: string[] }> {
  const result = { parts: [] as DishPart[], missing: [] as MissingCostInput[], dishIds: [] as string[] }
  for (const { change, quantity, unit } of added) {
    const amount = { quantity: times(quantity, factor), unit }
    if (change.addIngredientId) result.parts.push({ ingredientId: change.addIngredientId, ...amount })
    if (change.addRecipeId) result.parts.push({ recipeId: change.addRecipeId, ...amount })
    if (change.addDishId) {
      const inner = await composeDish(db, tenantId, change.addDishId, { factor: factor.times(quantity!), path }, cache)
      result.parts.push(...inner.parts)
      result.missing.push(...inner.missing)
      result.dishIds.push(...inner.dishIds)
    }
  }
  return result
}

// Item 3.37: what one sale of a dish is made of, for a given choice — the
// one answer (rule 5) that its cost, price and allergens are all worked
// out from. Without `choices`, required groups stand at their default.
// `cache` (item 3.50): shared by a caller composing many dishes in one
// request, so a sub-recipe or ingredient reached by more than one of them
// is read once; left undefined by a caller composing just one.
export async function composeDish(
  db: Database,
  tenantId: string,
  dishId: string,
  { choices = [], portion: override, factor = new Decimal(1), path = [] }: { choices?: DishChoice[]; portion?: { quantity?: string; unit?: string }; factor?: Decimal; path?: string[] } = {},
  cache?: CostCache,
): Promise<DishComposition> {
  if (path.includes(dishId)) throw new DishCostError('a combo contains itself')
  const inside = [...path, dishId]
  const base = await loadDishBase(db, tenantId, dishId, override, cache)
  const [groups, components] = await Promise.all([cache ? cache.optionGroups(dishId) : loadOptionGroups(db, tenantId, dishId), cache ? cache.components(dishId) : loadComponents(db, tenantId, dishId)])
  const stray = choices.find((choice) => choice.componentId && !components.some((component) => component.id === choice.componentId))
  if (stray) throw new DishChoiceError(`${stray.componentId} is not part of this combo`)

  const missing: MissingCostInput[] = []
  if (!base.portion && components.length === 0) {
    const name = (await loadEntityNames(db, tenantId, 'dish', [dishId])).get(dishId)?.label || dishId
    missing.push({ kind: 'recipe', entityTypeKey: 'dish', id: dishId, name })
  }
  const picked = pick(groups, choices.filter((choice) => !choice.componentId), missing)
  const applied = applyChanges(base.lines, picked)
  const added = await partsFromAdded(db, tenantId, applied.added, factor, inside, cache)

  const result: DishComposition = {
    portion: base.portion,
    parts: [...partsFromLines(base, applied.removed.length > 0 ? applied.lines : base.lines, factor), ...added.parts],
    selected: picked.map(({ group, option, quantity }) => ({
      optionId: option.id,
      optionGroupId: group.id,
      name: option.name,
      quantity: factor.times(quantity).toString(),
      componentId: null,
      isDefault: option.isDefault,
      addsSomething: option.changes.some(addsSomething),
    })),
    missing: [...missing, ...applied.missing, ...added.missing],
    dishIds: [dishId, ...added.dishIds],
  }
  for (const component of components) {
    const inner = await composeDish(
      db,
      tenantId,
      component.dishId,
      {
        choices: choices.filter((choice) => choice.componentId === component.id).map((choice) => ({ ...choice, componentId: null })),
        factor: factor.times(component.quantity),
        path: inside,
      },
      cache,
    )
    result.parts.push(...inner.parts)
    result.selected.push(...inner.selected.map((option) => ({ ...option, componentId: component.id })))
    result.missing.push(...inner.missing)
    result.dishIds.push(...inner.dishIds)
  }
  return result
}
