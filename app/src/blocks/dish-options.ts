import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { optionGroups, options } from '../db/schema.js'
import { labelOf, loadEntityNames } from '../entities/names.js'
import { calculatePartsCost } from './cost.js'
import type { CostCache } from './cost-cache.js'
import { addsSomething, applyChanges, defaultOf, type DishOption, loadComponents, loadDishBase, loadOptionChanges, loadOptionGroups, partsFromAdded, partsFromLines } from './dish-choices.js'
import type { MissingCostInput } from './missing.js'
import { optionPriceOrFree, type PricePlace } from './pricing.js'

type Database = NodePgDatabase<Record<string, unknown>>

export interface OfferedOption {
  id: string
  name: string
  isDefault: boolean
  paused: boolean
  // What one of it changes the cost by: against the group's default, or
  // against leaving it out. Null if that cannot be known yet, see `missing`.
  extraCost: string | null
  missing: MissingCostInput[]
  // What it adds to the price here. Null: none entered.
  extraPrice: string | null
}

export interface OfferedGroup {
  id: string
  name: string
  min: number
  max: number | null
  allowRepeat: boolean
  // For a combo: which dish in it this is chosen for.
  componentId: string | null
  dish: string | null
  options: OfferedOption[]
}

// Cost of what an option puts in, less what it takes out — on its own, so
// an ingredient missing elsewhere in the dish does not hide it. `cache`
// (item 3.50) is shared by a caller checking many options across many
// dishes in one request (price-review.ts); left undefined for a single
// dish's own option list.
async function costEffect(db: Database, tenantId: string, dishId: string, option: DishOption, cache?: CostCache): Promise<{ amount: string | null; missing: MissingCostInput[]; gained: string | null }> {
  const base = await loadDishBase(db, tenantId, dishId, undefined, cache)
  const applied = applyChanges(base.lines, [{ option, quantity: 1 }])
  const added = await partsFromAdded(db, tenantId, applied.added, undefined, [dishId], cache)
  const replacements = applied.replacements.length > 0 ? partsFromLines(base, applied.replacements) : []
  const [gained, saved] = await Promise.all([
    calculatePartsCost(db, tenantId, [...replacements, ...added.parts], [...applied.missing, ...added.missing], cache),
    calculatePartsCost(db, tenantId, applied.removed.length > 0 ? partsFromLines(base, applied.removed) : [], undefined, cache),
  ])
  const missing = [...gained.missing, ...saved.missing]
  return { amount: missing.length === 0 ? new Decimal(gained.totalCost!).minus(saved.totalCost!).toString() : null, missing, gained: gained.costSoFar }
}

// What choosing an option puts into one of this dish, as far as it is
// known, leaving aside what it takes out: with it, the dish costs at most
// this much more than without.
export async function optionGainOnDish(db: Database, tenantId: string, dishId: string, optionId: string, cache?: CostCache): Promise<string | null> {
  const changes = (await loadOptionChanges(db, tenantId, [optionId])).get(optionId) ?? []
  return (await costEffect(db, tenantId, dishId, { id: optionId, name: optionId, isDefault: false, paused: false, changes }, cache)).gained
}

// Item 3.37: everything that can be chosen on a dish, and what each option
// costs and sells at.
export async function listDishOptions(db: Database, tenantId: string, dishId: string, place: PricePlace = {}, cache?: CostCache): Promise<OfferedGroup[]> {
  const components = await loadComponents(db, tenantId, dishId)
  const names = await loadEntityNames(db, tenantId, 'dish', components.map((component) => component.dishId))
  const result: OfferedGroup[] = []
  for (const source of [{ id: null, dishId }, ...components]) {
    for (const group of await loadOptionGroups(db, tenantId, source.dishId)) {
      const defaults = defaultOf(group)
      // With several defaults there is no single one to compare with.
      const against = defaults?.length === 1 ? await costEffect(db, tenantId, source.dishId, defaults[0]!.option, cache) : null
      const offered: OfferedOption[] = []
      for (const option of group.options) {
        const effect = await costEffect(db, tenantId, source.dishId, option, cache)
        const missing = [...effect.missing, ...(against?.missing ?? [])]
        offered.push({
          id: option.id,
          name: option.name,
          isDefault: option.isDefault,
          paused: option.paused,
          extraCost: missing.length === 0 ? new Decimal(effect.amount!).minus(against?.amount ?? 0).toString() : null,
          missing: missing.filter((item, i) => missing.findIndex((other) => JSON.stringify(other) === JSON.stringify(item)) === i),
          extraPrice: await optionPriceOrFree(db, tenantId, { optionId: option.id, isDefault: option.isDefault, addsSomething: option.changes.some(addsSomething) }, place),
        })
      }
      const { id, name, min, max, allowRepeat } = group
      result.push({ id, name, min, max, allowRepeat, componentId: source.id, dish: source.id ? (names.get(source.dishId)?.label ?? source.dishId) : null, options: offered })
    }
  }
  return result
}

// For the price review: an option by itself, away from any dish. A swap's
// cost depends on the dish, so it has none here.
export async function describeOption(db: Database, tenantId: string, optionId: string, cache?: CostCache): Promise<{ name: string; cost: { amount: string; complete: boolean } | null } | null> {
  const [row] = await db
    .select({ option: options, group: optionGroups })
    .from(options)
    .innerJoin(optionGroups, eq(optionGroups.id, options.optionGroupId))
    .where(and(eq(options.tenantId, tenantId), eq(options.id, optionId)))
  if (!row) return null
  const nameOf = (item: { nameZh: string | null; nameEn: string | null }) => labelOf({ name_zh: item.nameZh ?? '', name_en: item.nameEn ?? '' })
  const name = `${nameOf(row.group)} · ${nameOf(row.option)}`
  const changes = (await loadOptionChanges(db, tenantId, [optionId])).get(optionId) ?? []
  if (changes.length === 0 || changes.some((change) => change.removeIngredientId ?? change.removeRecipeId)) return { name, cost: null }
  const applied = applyChanges([], [{ option: { id: optionId, name, isDefault: false, paused: false, changes }, quantity: 1 }])
  const added = await partsFromAdded(db, tenantId, applied.added, undefined, undefined, cache)
  const { costSoFar, complete } = await calculatePartsCost(db, tenantId, added.parts, [...applied.missing, ...added.missing], cache)
  return { name, cost: costSoFar === null ? null : { amount: costSoFar, complete } }
}
