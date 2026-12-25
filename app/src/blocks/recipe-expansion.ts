import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { ingredients, recipeLines, recipes } from '../db/schema.js'
import { convertUnit, loadConversionEdges } from './unit-conversion.js'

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

async function loadRecipe(db: Database, tenantId: string, recipeId: string) {
  const [row] = await db
    .select({ id: recipes.id, yieldQty: recipes.yieldQty, yieldUnit: recipes.yieldUnit })
    .from(recipes)
    .where(and(eq(recipes.tenantId, tenantId), eq(recipes.id, recipeId)))
    .limit(1)
  if (!row) throw new RecipeExpansionError(`recipe ${recipeId} not found`)
  return row
}

async function loadLines(db: Database, tenantId: string, recipeId: string) {
  return db
    .select({
      ingredientId: recipeLines.ingredientId,
      subRecipeId: recipeLines.subRecipeId,
      quantity: recipeLines.quantity,
      unit: recipeLines.unit,
    })
    .from(recipeLines)
    .where(and(eq(recipeLines.tenantId, tenantId), eq(recipeLines.recipeId, recipeId)))
}

async function loadIngredientBaseUnit(db: Database, tenantId: string, ingredientId: string): Promise<string> {
  const [row] = await db
    .select({ baseUnit: ingredients.baseUnit })
    .from(ingredients)
    .where(and(eq(ingredients.tenantId, tenantId), eq(ingredients.id, ingredientId)))
    .limit(1)
  if (!row) throw new RecipeExpansionError(`ingredient ${ingredientId} not found`)
  return row.baseUnit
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
export async function expandRecipe(db: Database, tenantId: string, recipeId: string): Promise<ExpandedLine[]> {
  const edges = await loadConversionEdges(db, tenantId)
  const totals = new Map<string, { quantity: Decimal; unit: string }>()

  async function walk(currentRecipeId: string, scaleFactor: Decimal, ancestry: Set<string>): Promise<void> {
    if (ancestry.has(currentRecipeId)) {
      throw new RecipeExpansionError(`recipe ${currentRecipeId} is its own ancestor — cycle detected`)
    }
    const nextAncestry = new Set(ancestry)
    nextAncestry.add(currentRecipeId)

    const lines = await loadLines(db, tenantId, currentRecipeId)
    for (const line of lines) {
      if (line.ingredientId) {
        const existing = totals.get(line.ingredientId)
        const baseUnit = existing?.unit ?? (await loadIngredientBaseUnit(db, tenantId, line.ingredientId))
        const amount = scaleFactor.times(line.quantity)
        const normalized = new Decimal(convertUnit(amount.toString(), line.unit, baseUnit, edges, line.ingredientId))
        totals.set(line.ingredientId, { quantity: (existing?.quantity ?? new Decimal(0)).plus(normalized), unit: baseUnit })
      } else if (line.subRecipeId) {
        const subRecipe = await loadRecipe(db, tenantId, line.subRecipeId)
        const requested = convertUnit(line.quantity, line.unit, subRecipe.yieldUnit, edges)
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
