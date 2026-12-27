import { and, eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { dishes } from '../db/schema.js'
import { labelOf } from '../entities/names.js'
import { applyChanges, composeDish, type DishChoice, type DishPart, loadComponents, loadDishBase, loadOptionGroups, partsFromAdded, partsFromLines } from './dish-choices.js'

type Database = NodePgDatabase<Record<string, unknown>>

// Item 3.36. Two answers, side by side: what the ingredients say, and what
// someone stated by hand. Where they differ, both are shown — picking one
// silently is how someone gets hurt.
export interface DishAllergens {
  // False: part of it has no recipe yet, or a required choice is open, so
  // `derived` is not the whole answer.
  known: boolean
  derived: Array<{ allergen: string; from: Array<{ id: string; name: string }> }>
  // Empty means nothing was stated, not "contains none".
  stated: string[]
  // Only filled when both sides have something to compare.
  onlyDerived: string[]
  onlyStated: string[]
  // What each option brings when chosen; those with none entered are left
  // out, which is not the same as free of any.
  options: Array<{ optionId: string; name: string; componentId: string | null; allergens: string[] }>
}

const normalize = (allergen: string) => allergen.trim().toLowerCase()

type Source = { id: string; name: string }

// Ingredients with an allergen entered, reached from these parts. Walks
// every line through sub-recipes, whatever its amount: "适量" soy sauce
// still contains soy (which is why this is not built on expandRecipe).
// UNION, not UNION ALL, so a recipe cycle ends.
async function allergensOfParts(db: Database, tenantId: string, parts: DishPart[]): Promise<Map<string, Source[]>> {
  // A recipe with a changed line counts by its lines, so what was left out
  // is really out.
  const own = parts.flatMap((part): Array<{ ingredientId?: string | null; recipeId?: string | null }> =>
    part.lines ? part.lines.map((line) => ({ ingredientId: line.ingredientId, recipeId: line.subRecipeId })) : [part],
  )
  const ingredientIds = own.flatMap((part) => (part.ingredientId ? [part.ingredientId] : []))
  const recipeIds = own.flatMap((part) => (part.recipeId ? [part.recipeId] : []))
  const { rows } = await db.execute<{ id: string; name_zh: string | null; name_en: string | null; allergens: string[] }>(sql`
    WITH RECURSIVE used(recipe_id) AS (
      SELECT unnest(${sql.param(recipeIds)}::uuid[])
      UNION
      SELECT rl.sub_recipe_id FROM recipe_lines rl JOIN used ON rl.recipe_id = used.recipe_id
      WHERE rl.tenant_id = ${tenantId} AND rl.sub_recipe_id IS NOT NULL
    )
    SELECT i.id, i.name_zh, i.name_en, i.allergens FROM ingredients i
    WHERE i.tenant_id = ${tenantId} AND (
      i.id = ANY(${sql.param(ingredientIds)}::uuid[])
      OR i.id IN (SELECT rl.ingredient_id FROM recipe_lines rl JOIN used ON rl.recipe_id = used.recipe_id WHERE rl.tenant_id = ${tenantId})
    )
    ORDER BY i.name_zh, i.name_en
  `)
  const found = new Map<string, Source[]>()
  for (const row of rows) {
    const from = { id: row.id, name: labelOf({ name_zh: row.name_zh ?? '', name_en: row.name_en ?? '' }) || row.id }
    for (const allergen of new Set(row.allergens.map(normalize).filter(Boolean))) found.set(allergen, [...(found.get(allergen) ?? []), from])
  }
  return found
}

async function statedOn(db: Database, tenantId: string, dishIds: string[]): Promise<string[]> {
  if (dishIds.length === 0) return []
  const rows = await db.select({ stated: dishes.statedAllergens }).from(dishes).where(and(eq(dishes.tenantId, tenantId), inArray(dishes.id, dishIds)))
  return rows.flatMap((row) => row.stated.map(normalize)).filter(Boolean)
}

// For the dish as chosen (item 3.37), and what each option it offers would
// bring along. A combo states what the dishes in it state.
export async function calculateDishAllergens(db: Database, tenantId: string, dishId: string, choices?: DishChoice[]): Promise<DishAllergens> {
  const composition = await composeDish(db, tenantId, dishId, { choices })
  const derived = await allergensOfParts(db, tenantId, composition.parts)
  const stated = [...new Set(await statedOn(db, tenantId, composition.dishIds))].sort()
  const known = !composition.missing.some((item) => item.kind === 'recipe' || item.kind === 'choice')
  const comparable = known && stated.length > 0

  const options: DishAllergens['options'] = []
  for (const { componentId, dishId: optionDishId } of [{ componentId: null, dishId }, ...(await loadComponents(db, tenantId, dishId)).map((c) => ({ componentId: c.id, dishId: c.dishId }))]) {
    const base = await loadDishBase(db, tenantId, optionDishId)
    for (const group of await loadOptionGroups(db, tenantId, optionDishId)) {
      for (const option of group.options) {
        const applied = applyChanges(base.lines, [{ option, quantity: 1 }])
        const added = await partsFromAdded(db, tenantId, applied.added, undefined, [optionDishId])
        const brought = await allergensOfParts(db, tenantId, [...(applied.replacements.length > 0 ? partsFromLines(base, applied.replacements) : []), ...added.parts])
        const allergens = [...new Set([...brought.keys(), ...(await statedOn(db, tenantId, added.dishIds))])].sort()
        if (allergens.length > 0) options.push({ optionId: option.id, name: option.name, componentId, allergens })
      }
    }
  }

  const derivedKeys = [...derived.keys()].sort()
  return {
    known,
    derived: derivedKeys.map((allergen) => ({ allergen, from: derived.get(allergen)! })),
    stated,
    onlyDerived: comparable ? derivedKeys.filter((key) => !stated.includes(key)) : [],
    onlyStated: comparable ? stated.filter((key) => !derived.has(key)) : [],
    options,
  }
}
