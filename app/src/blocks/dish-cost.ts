import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { calculatePartsCost, type CostResult } from './cost.js'
import { composeDish, type DishChoice, type SelectedOption } from './dish-choices.js'

export { DishCostError } from './dish-choices.js'

type Database = NodePgDatabase<Record<string, unknown>>

export interface DishCostResult extends CostResult {
  // How much of the recipe this cost is for — shown next to the total so
  // the number can never be read as "the whole pot" by mistake (rule 5).
  // Null when the dish has nothing to take a portion of.
  portion: { quantity: string; unit: string } | null
  // The options it is for, defaults included (item 3.37).
  selected: SelectedOption[]
}

// Item 3.29: what one sale of a dish costs — the one definition (rule 5)
// behind the dish page, the overview, views, triggers and outputs. A dish
// says how much of its recipe one sale uses (`recipe_quantity`, default 1,
// in `recipe_unit`, default the recipe's own yield unit); `calculateCost`
// stays a recipe-level block that costs whatever quantity it is asked for.
// A dish without a recipe is an incomplete cost, not an error (item 3.36).
// `choices` prices one particular choice; a combo adds up what is in it
// (item 3.37, blocks/dish-choices.ts).
export async function calculateDishCost(
  db: Database,
  tenantId: string,
  dishId: string,
  { choices, ...portion }: { quantity?: string; unit?: string; choices?: DishChoice[] } = {},
): Promise<DishCostResult> {
  const composition = await composeDish(db, tenantId, dishId, { choices, portion })
  const cost = await calculatePartsCost(db, tenantId, composition.parts, composition.missing)
  return { ...cost, portion: composition.portion, selected: composition.selected }
}
