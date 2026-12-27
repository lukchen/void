import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { dishes, recipes } from '../db/schema.js'
import { calculateCost, type CostResult } from './cost.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class DishCostError extends Error {
  constructor(
    message: string,
    public readonly reason: 'no_dish' | 'no_recipe',
  ) {
    super(message)
    this.name = 'DishCostError'
  }
}

export interface DishCostResult extends CostResult {
  // How much of the recipe this cost is for — shown next to the total so
  // the number can never be read as "the whole pot" by mistake (rule 5).
  portion: { quantity: string; unit: string }
}

// Item 3.29: what one sale of a dish costs — the one definition (rule 5)
// behind the dish page, the overview, views, triggers and outputs. A dish
// says how much of its recipe one sale uses (`recipe_quantity`, default 1,
// in `recipe_unit`, default the recipe's own yield unit); `calculateCost`
// stays a recipe-level block that costs whatever quantity it is asked for.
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
    })
    .from(dishes)
    .leftJoin(recipes, and(eq(recipes.id, dishes.recipeId), eq(recipes.tenantId, dishes.tenantId)))
    .where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, dishId)))
    .limit(1)
  if (!dish) throw new DishCostError('no such dish', 'no_dish')
  if (!dish.recipeId || !dish.yieldUnit) throw new DishCostError('this dish has no recipe yet', 'no_recipe')

  const portion = { quantity: override.quantity ?? dish.quantity, unit: override.unit ?? dish.unit ?? dish.yieldUnit }
  const cost = await calculateCost(db, tenantId, dish.recipeId, portion.quantity, portion.unit)
  return { ...cost, portion }
}
