import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { ingredients, recipeLines, recipes } from '../db/schema.js'
import { labelOf } from '../entities/names.js'
import type { CostCache } from './cost-cache.js'
import { describeMissing, type MissingCostInput } from './missing.js'
import { convertUnit, loadConversionEdges, UnitConversionError } from './unit-conversion.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class RecipeExpansionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RecipeExpansionError'
  }
}

export interface ExpandedLine {
  ingredientId: string
  quantity: string
  unit: string
}

export type OnMissing = (missing: MissingCostInput) => void

const nameOf = (row: { nameZh: string | null; nameEn: string | null }) => labelOf({ name_zh: row.nameZh ?? '', name_en: row.nameEn ?? '' })

async function loadRecipe(db: Database, tenantId: string, recipeId: string, cache?: CostCache) {
  const row = cache
    ? await cache.recipe(recipeId)
    : await db
        .select({ id: recipes.id, nameZh: recipes.nameZh, nameEn: recipes.nameEn, yieldQty: recipes.yieldQty, yieldUnit: recipes.yieldUnit })
        .from(recipes)
        .where(and(eq(recipes.tenantId, tenantId), eq(recipes.id, recipeId)))
        .limit(1)
        .then(([r]) => r)
  if (!row) throw new RecipeExpansionError(`recipe ${recipeId} not found`)
  return row
}

export type RecipeLine = Pick<typeof recipeLines.$inferSelect, 'ingredientId' | 'subRecipeId' | 'quantity' | 'unit' | 'quantityNote'>

// `cache` (item 3.50) shares one read of a sub-recipe's lines across every
// dish in a request that uses it, instead of one query per dish.
export async function loadRecipeLines(db: Database, tenantId: string, recipeId: string, cache?: CostCache): Promise<RecipeLine[]> {
  if (cache) return cache.recipeLines(recipeId)
  return db
    .select({
      ingredientId: recipeLines.ingredientId,
      subRecipeId: recipeLines.subRecipeId,
      quantity: recipeLines.quantity,
      unit: recipeLines.unit,
      quantityNote: recipeLines.quantityNote,
    })
    .from(recipeLines)
    .where(and(eq(recipeLines.tenantId, tenantId), eq(recipeLines.recipeId, recipeId)))
}

async function loadIngredient(db: Database, tenantId: string, ingredientId: string, cache?: CostCache) {
  const row = cache
    ? await cache.ingredient(ingredientId)
    : await db
        .select({ baseUnit: ingredients.baseUnit, nameZh: ingredients.nameZh, nameEn: ingredients.nameEn })
        .from(ingredients)
        .where(and(eq(ingredients.tenantId, tenantId), eq(ingredients.id, ingredientId)))
        .limit(1)
        .then(([r]) => r)
  if (!row) throw new RecipeExpansionError(`ingredient ${ingredientId} not found`)
  return row
}

// Recursively walks a recipe's lines through any sub_recipe_id, into a
// flat list with one entry per ingredient actually used.
//
// Each sub-recipe's own lines are scaled by how much of that sub-recipe
// this line actually calls for: (requested quantity, converted into the
// sub-recipe's own yield unit via 2.1) / (the sub-recipe's own declared
// yield). That's the only scaling this block does — rescaling the whole
// result to an arbitrary target output weight, and accounting for
// raw-vs-usable yield loss, is item 2.3's job, built on top of this one.
//
// Quantities are summed and normalized to each ingredient's own base unit
// (ingredients.base_unit) via 2.1, so the same ingredient reached through
// two different branches — even specified in different units — ends up
// as one total line instead of two.
//
// A quantity that is unknown or cannot be converted throws, naming the
// ingredient — unless `onMissing` is given: then it is reported there and left out, so
// a caller can list everything missing instead of only the first.
//
// `ownLines` stands in for the recipe's own lines (not its sub-recipes'),
// for a dish ordered with something swapped or left out (item 3.37).
export async function expandRecipe(db: Database, tenantId: string, recipeId: string, onMissing?: OnMissing, ownLines?: RecipeLine[], cache?: CostCache): Promise<ExpandedLine[]> {
  const edges = cache ? await cache.conversionEdges() : await loadConversionEdges(db, tenantId)
  const totals = new Map<string, { quantity: Decimal; unit: string }>()

  type About = Pick<MissingCostInput, 'entityTypeKey' | 'id' | 'name'>

  function convertOrReport(amount: string, fromUnit: string, toUnit: string, about: About): string | null {
    try {
      return convertUnit(amount, fromUnit, toUnit, edges, about.entityTypeKey === 'ingredient' ? about.id : null)
    } catch (error) {
      if (!(error instanceof UnitConversionError)) throw error
      const missing: MissingCostInput = { kind: 'conversion', ...about, fromUnit, toUnit }
      if (!onMissing) throw new UnitConversionError(describeMissing(missing))
      onMissing(missing)
      return null
    }
  }

  function reportNoAmount(about: About, note: string | null): void {
    const missing: MissingCostInput = { kind: 'amount', ...about, note: note ?? '' }
    if (!onMissing) throw new RecipeExpansionError(describeMissing(missing))
    onMissing(missing)
  }

  async function walk(currentRecipeId: string, scaleFactor: Decimal, ancestry: Set<string>): Promise<void> {
    if (ancestry.has(currentRecipeId)) {
      throw new RecipeExpansionError(`recipe ${currentRecipeId} is its own ancestor — cycle detected`)
    }
    const nextAncestry = new Set(ancestry)
    nextAncestry.add(currentRecipeId)

    const lines = ancestry.size === 0 && ownLines ? ownLines : await loadRecipeLines(db, tenantId, currentRecipeId, cache)
    for (const line of lines) {
      if (line.ingredientId) {
        const existing = totals.get(line.ingredientId)
        const ingredient = await loadIngredient(db, tenantId, line.ingredientId, cache)
        const about: About = { entityTypeKey: 'ingredient', id: line.ingredientId, name: nameOf(ingredient) || line.ingredientId }
        if (line.quantity === null || line.unit === null) {
          reportNoAmount(about, line.quantityNote)
          continue
        }
        const normalized = convertOrReport(scaleFactor.times(line.quantity).toString(), line.unit, ingredient.baseUnit, about)
        if (normalized === null) continue
        totals.set(line.ingredientId, { quantity: (existing?.quantity ?? new Decimal(0)).plus(normalized), unit: ingredient.baseUnit })
      } else if (line.subRecipeId) {
        const subRecipe = await loadRecipe(db, tenantId, line.subRecipeId, cache)
        const about: About = { entityTypeKey: 'recipe', id: line.subRecipeId, name: nameOf(subRecipe) || line.subRecipeId }
        if (line.quantity === null || line.unit === null) {
          reportNoAmount(about, line.quantityNote)
          continue
        }
        const requested = convertOrReport(line.quantity, line.unit, subRecipe.yieldUnit, about)
        if (requested === null) continue
        const lineScale = new Decimal(requested).dividedBy(subRecipe.yieldQty)
        await walk(line.subRecipeId, scaleFactor.times(lineScale), nextAncestry)
      }
      // No final `else`: recipe_lines_exactly_one_reference (core-schema.ts)
      // already guarantees exactly one of the two is set at the DB level.
    }
  }

  await walk(recipeId, new Decimal(1), new Set())

  return [...totals.entries()].map(([ingredientId, { quantity, unit }]) => ({
    ingredientId,
    quantity: quantity.toString(),
    unit,
  }))
}
