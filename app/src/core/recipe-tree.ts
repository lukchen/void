import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

export interface RecipeTreeLine {
  id: string
  recipeId: string
  ingredientId: string | null
  subRecipeId: string | null
  // Null when the recipe gives no amount (item 3.34).
  quantity: string | null
  unit: string | null
  depth: number
}

interface RawRecipeTreeRow {
  id: string
  recipe_id: string
  ingredient_id: string | null
  sub_recipe_id: string | null
  quantity: string | null
  unit: string | null
  depth: number
}

// Structural traversal only: returns each recipe_line reachable from a
// dish's recipe, recursing through sub-recipes, as entered — no unit
// conversion and no scaling by yield ratios. Turning this into actual
// ingredient-level quantities is the recipe-expansion domain block (item
// 2.x), not a core-table concern.
export async function getDishRecipeTree(
  db: NodePgDatabase<Record<string, unknown>>,
  tenantId: string,
  dishId: string,
): Promise<RecipeTreeLine[]> {
  const result = await db.execute(sql`
    WITH RECURSIVE tree AS (
      SELECT
        rl.id,
        rl.recipe_id,
        rl.ingredient_id,
        rl.sub_recipe_id,
        rl.quantity,
        rl.unit,
        1 AS depth
      FROM recipe_lines rl
      JOIN dishes d ON d.recipe_id = rl.recipe_id
      WHERE d.id = ${dishId} AND d.tenant_id = ${tenantId} AND rl.tenant_id = ${tenantId}

      UNION ALL

      SELECT
        rl.id,
        rl.recipe_id,
        rl.ingredient_id,
        rl.sub_recipe_id,
        rl.quantity,
        rl.unit,
        tree.depth + 1
      FROM recipe_lines rl
      JOIN tree ON rl.recipe_id = tree.sub_recipe_id
      WHERE rl.tenant_id = ${tenantId}
    )
    SELECT * FROM tree ORDER BY depth, id
  `)

  const rows = result.rows as unknown as RawRecipeTreeRow[]
  return rows.map((row) => ({
    id: row.id,
    recipeId: row.recipe_id,
    ingredientId: row.ingredient_id,
    subRecipeId: row.sub_recipe_id,
    quantity: row.quantity,
    unit: row.unit,
    depth: Number(row.depth),
  }))
}
