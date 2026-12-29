import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { dishes, ingredients, recipes } from '../db/schema.js'
import { type CurrentPrice, findPreferredQuote, loadFreeIngredients } from './cost.js'
import { loadComponents as loadComponentsDirect, loadOptionChanges, loadOptionGroups as loadOptionGroupsDirect, type OptionChange } from './dish-choices.js'
import { type RecipeLine, loadRecipeLines as loadRecipeLinesDirect } from './recipe-expansion.js'
import { type ConversionEdge, loadConversionEdges } from './unit-conversion.js'
import { loadYieldRatios } from './yield-loss.js'

type Database = NodePgDatabase<Record<string, unknown>>

export interface RecipeRow {
  id: string
  nameZh: string | null
  nameEn: string | null
  yieldQty: string
  yieldUnit: string
}

export interface IngredientRow {
  baseUnit: string
  nameZh: string | null
  nameEn: string | null
}

// Item 3.50: `getNeededAttention` and `reviewFirstPrices` each cost many
// dishes in one call, and every one of them reads the same tenant-wide
// unit-conversion table, yield ratios and "costs nothing" ingredients, plus
// whatever recipes, sub-recipes, ingredients and preferred quotes they
// happen to share. Measured on the 43-dish test fixture: 2599 queries,
// 354 distinct — the conversion table alone was read 154 times. One
// instance of this, created by the caller and threaded through every dish
// it costs, means each of those is read once no matter how many dishes
// reach it.
//
// Scoped to the one call that creates it and never reused across requests
// (rule 6, rule 9: current cost is always live) — nothing here outlives a
// single `getNeededAttention`/`reviewFirstPrices`/`calculateDishCost` call,
// so a write right after is read fresh by whatever comes next, same as
// without a cache at all.
export class CostCache {
  private conversionEdgesPromise?: Promise<ConversionEdge[]>
  private yieldRatiosPromise?: Promise<Map<string, string>>
  private freeIngredientsPromise?: Promise<Map<string, string>>
  private readonly recipeRows = new Map<string, Promise<RecipeRow | undefined>>()
  private readonly recipeLineRows = new Map<string, Promise<RecipeLine[]>>()
  private readonly ingredientRows = new Map<string, Promise<IngredientRow | undefined>>()
  private readonly preferredQuotes = new Map<string, Promise<(CurrentPrice & { quotedAt: Date | null }) | undefined>>()
  private readonly dishBaseRows = new Map<string, ReturnType<CostCache['loadDishBaseRow']>>()
  private readonly optionGroupRows = new Map<string, ReturnType<typeof loadOptionGroupsDirect>>()
  private readonly componentRows = new Map<string, ReturnType<typeof loadComponentsDirect>>()
  private readonly optionChangeRows = new Map<string, Promise<OptionChange[]>>()

  constructor(
    private readonly db: Database,
    private readonly tenantId: string,
  ) {}

  conversionEdges(): Promise<ConversionEdge[]> {
    this.conversionEdgesPromise ??= loadConversionEdges(this.db, this.tenantId)
    return this.conversionEdgesPromise
  }

  yieldRatios(): Promise<Map<string, string>> {
    this.yieldRatiosPromise ??= loadYieldRatios(this.db, this.tenantId)
    return this.yieldRatiosPromise
  }

  freeIngredients(): Promise<Map<string, string>> {
    this.freeIngredientsPromise ??= loadFreeIngredients(this.db, this.tenantId)
    return this.freeIngredientsPromise
  }

  recipe(recipeId: string): Promise<RecipeRow | undefined> {
    let cached = this.recipeRows.get(recipeId)
    if (!cached) {
      cached = this.db
        .select({ id: recipes.id, nameZh: recipes.nameZh, nameEn: recipes.nameEn, yieldQty: recipes.yieldQty, yieldUnit: recipes.yieldUnit })
        .from(recipes)
        .where(and(eq(recipes.tenantId, this.tenantId), eq(recipes.id, recipeId)))
        .limit(1)
        .then(([row]) => row)
      this.recipeRows.set(recipeId, cached)
    }
    return cached
  }

  recipeLines(recipeId: string): Promise<RecipeLine[]> {
    let cached = this.recipeLineRows.get(recipeId)
    if (!cached) {
      cached = loadRecipeLinesDirect(this.db, this.tenantId, recipeId)
      this.recipeLineRows.set(recipeId, cached)
    }
    return cached
  }

  ingredient(ingredientId: string): Promise<IngredientRow | undefined> {
    let cached = this.ingredientRows.get(ingredientId)
    if (!cached) {
      cached = this.db
        .select({ baseUnit: ingredients.baseUnit, nameZh: ingredients.nameZh, nameEn: ingredients.nameEn })
        .from(ingredients)
        .where(and(eq(ingredients.tenantId, this.tenantId), eq(ingredients.id, ingredientId)))
        .limit(1)
        .then(([row]) => row)
      this.ingredientRows.set(ingredientId, cached)
    }
    return cached
  }

  preferredQuote(ingredientId: string): Promise<(CurrentPrice & { quotedAt: Date | null }) | undefined> {
    let cached = this.preferredQuotes.get(ingredientId)
    if (!cached) {
      cached = findPreferredQuote(this.db, this.tenantId, ingredientId)
      this.preferredQuotes.set(ingredientId, cached)
    }
    return cached
  }

  // The dish row `loadDishBase` (dish-choices.ts) itself reads, apart from
  // its `override` argument — that never changes which row comes back,
  // only how the caller turns it into a portion, so it caches cleanly by
  // dishId alone. Read repeatedly in a price review's option fan-out: the
  // same dish checked against several options, or reached through several
  // combos it is a component of.
  private loadDishBaseRow(dishId: string) {
    return this.db
      .select({
        recipeId: dishes.recipeId,
        ingredientId: dishes.ingredientId,
        quantity: dishes.recipeQuantity,
        unit: dishes.recipeUnit,
        yieldUnit: recipes.yieldUnit,
        baseUnit: ingredients.baseUnit,
      })
      .from(dishes)
      .leftJoin(recipes, and(eq(recipes.id, dishes.recipeId), eq(recipes.tenantId, dishes.tenantId)))
      .leftJoin(ingredients, and(eq(ingredients.id, dishes.ingredientId), eq(ingredients.tenantId, dishes.tenantId)))
      .where(and(eq(dishes.tenantId, this.tenantId), eq(dishes.id, dishId)))
      .limit(1)
      .then(([row]) => row)
  }

  dishBaseRow(dishId: string): ReturnType<CostCache['loadDishBaseRow']> {
    let cached = this.dishBaseRows.get(dishId)
    if (!cached) {
      cached = this.loadDishBaseRow(dishId)
      this.dishBaseRows.set(dishId, cached)
    }
    return cached
  }

  // A dish's option groups and combo components are the same regardless of
  // which choice is being priced — read once per dish instead of once per
  // (dish, choice) a price review's option fan-out checks it against.
  optionGroups(dishId: string): ReturnType<typeof loadOptionGroupsDirect> {
    let cached = this.optionGroupRows.get(dishId)
    if (!cached) {
      cached = loadOptionGroupsDirect(this.db, this.tenantId, dishId, this)
      this.optionGroupRows.set(dishId, cached)
    }
    return cached
  }

  // One option's changes, shared by every dish whose option group includes
  // it — several dishes commonly point at the same group (item 3.52).
  async optionChanges(optionIds: string[]): Promise<Map<string, OptionChange[]>> {
    const missing = optionIds.filter((id) => !this.optionChangeRows.has(id))
    if (missing.length > 0) {
      const loaded = loadOptionChanges(this.db, this.tenantId, missing)
      for (const id of missing) this.optionChangeRows.set(id, loaded.then((rows) => rows.get(id) ?? []))
    }
    const result = new Map<string, OptionChange[]>()
    for (const id of optionIds) result.set(id, await this.optionChangeRows.get(id)!)
    return result
  }

  components(dishId: string): ReturnType<typeof loadComponentsDirect> {
    let cached = this.componentRows.get(dishId)
    if (!cached) {
      cached = loadComponentsDirect(this.db, this.tenantId, dishId)
      this.componentRows.set(dishId, cached)
    }
    return cached
  }
}
