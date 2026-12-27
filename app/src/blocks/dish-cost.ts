import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { dishes, ingredients, recipes } from '../db/schema.js'
import { loadEntityNames } from '../entities/names.js'
import { calculateCost, calculateIngredientCost, type CostResult } from './cost.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class DishCostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DishCostError'
  }
}

export interface DishCostResult extends CostResult {
  // How much of the recipe this cost is for — shown next to the total so
  // the number can never be read as "the whole pot" by mistake (rule 5).
  // Null when the dish has nothing to take a portion of yet.
  portion: { quantity: string; unit: string } | null
}

// Item 3.29: what one sale of a dish costs — the one definition (rule 5)
// behind the dish page, the overview, views, triggers and outputs. A dish
// says how much of its recipe one sale uses (`recipe_quantity`, default 1,
// in `recipe_unit`, default the recipe's own yield unit); `calculateCost`
// stays a recipe-level block that costs whatever quantity it is asked for.
// A dish without a recipe is an incomplete cost, not an error (item 3.36).
export async function calculateDishCost(
  db: Database,
  tenantId: string,
  dishId: string,
  override: { quantity?: string; unit?: string } = {},
): Promise<DishCostResult> {
  const [dish] = await db
    .select({
      recipeId: dishes.recipeId,
      quantity: dishes.recipeQuantity,
      unit: dishes.recipeUnit,
      yieldUnit: recipes.yieldUnit,
      ingredientId: dishes.ingredientId,
      baseUnit: ingredients.baseUnit,
    })
    .from(dishes)
    .leftJoin(recipes, and(eq(recipes.id, dishes.recipeId), eq(recipes.tenantId, dishes.tenantId)))
    .leftJoin(ingredients, and(eq(ingredients.id, dishes.ingredientId), eq(ingredients.tenantId, dishes.tenantId)))
    .where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, dishId)))
    .limit(1)
  if (!dish) throw new DishCostError('no such dish')
  const defaultUnit = dish.yieldUnit ?? dish.baseUnit
  if (!defaultUnit) {
    const name = (await loadEntityNames(db, tenantId, 'dish', [dishId])).get(dishId)?.label || dishId
    return { complete: false, totalCost: null, costSoFar: null, missing: [{ kind: 'recipe', entityTypeKey: 'dish', id: dishId, name }], lines: [], portion: null }
  }

  const portion = { quantity: override.quantity ?? dish.quantity, unit: override.unit ?? dish.unit ?? defaultUnit }
  const cost = dish.recipeId
    ? await calculateCost(db, tenantId, dish.recipeId, portion.quantity, portion.unit)
    : await calculateIngredientCost(db, tenantId, dish.ingredientId!, portion.quantity, portion.unit)
  return { ...cost, portion }
}
