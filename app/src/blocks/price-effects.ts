import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { changeRecords, dishes } from '../db/schema.js'
import { labelOf } from '../entities/names.js'
import { calculateDishCost, DishCostError } from './dish-cost.js'

type Database = NodePgDatabase<Record<string, unknown>>

export interface PriceEffects {
  // Ingredient -> how many dishes wait for its price.
  dishesByIngredient: Record<string, number>
  // Dishes that wait for at least one of them, and those that wait for nothing else.
  dishes: number
  completed: string[]
}

// Item 3.42: what confirming the ingredient prices that are waiting does
// for the dishes on sale.
export async function pendingPriceEffects(db: Database, tenantId: string): Promise<PriceEffects> {
  const pending = await db
    .select({ patch: changeRecords.patch })
    .from(changeRecords)
    .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending'), eq(changeRecords.entityTypeKey, 'quote'), eq(changeRecords.operation, 'create')))
  const priced = new Set(pending.map(({ patch }) => patch as Record<string, unknown>).filter((patch) => patch.preferred === true).map((patch) => patch.ingredient_id as string))
  const effects: PriceEffects = { dishesByIngredient: {}, dishes: 0, completed: [] }
  if (priced.size === 0) return effects

  const rows = await db
    .select({ id: dishes.id, nameZh: dishes.nameZh, nameEn: dishes.nameEn })
    .from(dishes)
    .where(and(eq(dishes.tenantId, tenantId), eq(dishes.paused, false)))
  for (const dish of rows) {
    const missing = await calculateDishCost(db, tenantId, dish.id).then(
      (cost) => cost.missing,
      (error: unknown) => {
        if (error instanceof DishCostError) return []
        throw error
      },
    )
    const helped = new Set(missing.filter((item) => item.kind === 'quote' && priced.has(item.id)).map((item) => item.id))
    if (helped.size === 0) continue
    effects.dishes++
    for (const id of helped) effects.dishesByIngredient[id] = (effects.dishesByIngredient[id] ?? 0) + 1
    if (missing.every((item) => item.kind === 'quote' && priced.has(item.id))) effects.completed.push(labelOf({ name_zh: dish.nameZh ?? '', name_en: dish.nameEn ?? '' }))
  }
  return effects
}
