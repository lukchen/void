import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { dishes } from '../db/schema.js'
import { labelOf } from '../entities/names.js'
import { DishCostError } from './dish-cost.js'

type Database = NodePgDatabase<Record<string, unknown>>

// Item 3.36. Two answers, side by side: what the ingredients say, and what
// someone stated by hand. Where they differ, both are shown — picking one
// silently is how someone gets hurt.
export interface DishAllergens {
  // False: no recipe or ingredient yet, so `derived` says nothing.
  known: boolean
  derived: Array<{ allergen: string; from: Array<{ id: string; name: string }> }>
  // Empty means nothing was stated, not "contains none".
  stated: string[]
  // Only filled when both sides have something to compare.
  onlyDerived: string[]
  onlyStated: string[]
}

const normalize = (allergen: string) => allergen.trim().toLowerCase()

// Walks every line through sub-recipes, whatever its amount: "适量" soy
// sauce still contains soy (which is why this is not built on
// expandRecipe). UNION, not UNION ALL, so a recipe cycle ends.
export async function calculateDishAllergens(db: Database, tenantId: string, dishId: string): Promise<DishAllergens> {
  const [dish] = await db
    .select({ recipeId: dishes.recipeId, ingredientId: dishes.ingredientId, stated: dishes.statedAllergens })
    .from(dishes)
    .where(and(eq(dishes.tenantId, tenantId), eq(dishes.id, dishId)))
    .limit(1)
  if (!dish) throw new DishCostError('no such dish')

  const { rows } = await db.execute<{ id: string; name_zh: string | null; name_en: string | null; allergens: string[] }>(sql`
    WITH RECURSIVE used(recipe_id) AS (
      SELECT ${dish.recipeId}::uuid
      UNION
      SELECT rl.sub_recipe_id FROM recipe_lines rl JOIN used ON rl.recipe_id = used.recipe_id
      WHERE rl.tenant_id = ${tenantId} AND rl.sub_recipe_id IS NOT NULL
    )
    SELECT i.id, i.name_zh, i.name_en, i.allergens FROM ingredients i
    WHERE i.tenant_id = ${tenantId} AND (
      i.id = ${dish.ingredientId}::uuid
      OR i.id IN (SELECT rl.ingredient_id FROM recipe_lines rl JOIN used ON rl.recipe_id = used.recipe_id WHERE rl.tenant_id = ${tenantId})
    )
    ORDER BY i.name_zh, i.name_en
  `)

  const derived = new Map<string, DishAllergens['derived'][number]>()
  for (const row of rows) {
    const from = { id: row.id, name: labelOf({ name_zh: row.name_zh ?? '', name_en: row.name_en ?? '' }) || row.id }
    for (const allergen of new Set(row.allergens.map(normalize).filter(Boolean))) {
      const entry = derived.get(allergen)
      if (entry) entry.from.push(from)
      else derived.set(allergen, { allergen, from: [from] })
    }
  }

  const known = dish.recipeId !== null || dish.ingredientId !== null
  const stated = [...new Set(dish.stated.map(normalize).filter(Boolean))].sort()
  const comparable = known && stated.length > 0
  const derivedKeys = [...derived.keys()].sort()
  return {
    known,
    derived: derivedKeys.map((key) => derived.get(key)!),
    stated,
    onlyDerived: comparable ? derivedKeys.filter((key) => !stated.includes(key)) : [],
    onlyStated: comparable ? stated.filter((key) => !derived.has(key)) : [],
  }
}
