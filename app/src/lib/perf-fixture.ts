import { randomUUID } from 'node:crypto'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { createBusinessWithFirstStore } from '../business/service.js'
import { changeRecords } from '../db/writer-schema.js'
import {
  channels,
  dishComponents,
  dishes,
  dishOptionGroups,
  ingredients,
  optionChanges,
  optionGroups,
  options,
  orderLines,
  orders,
  quotes,
  rawFiles,
  recipeLines,
  recipes,
  suppliers,
} from '../db/schema.js'

type Database = NodePgDatabase<Record<string, unknown>>

// Item 3.52: a synthetic business, nothing real in it, sized to show
// whether an endpoint's query count grows with the data or stays bounded.
// `scale` 1 is a small business; `scale` 10 ("ten times as large", the
// backlog's own wording) is what a growing NoodleFan could look like in a
// year or two. Counts below are the scale-10 ones; scale 1 divides each by
// 10 (rounded up, at least 1).
const COUNTS_AT_SCALE_10 = {
  dishes: 200,
  combos: 30,
  ingredients: 300,
  quotes: 600,
  pendingChanges: 1500,
  orders: 5000,
} as const

export interface PerfFixture {
  tenantId: string
  storeId: string
  channelId: string
  dishIds: string[]
  comboIds: string[]
  ingredientIds: string[]
  optionIds: string[]
}

function countsFor(scale: number): typeof COUNTS_AT_SCALE_10 {
  const factor = scale / 10
  return Object.fromEntries(Object.entries(COUNTS_AT_SCALE_10).map(([key, value]) => [key, Math.max(1, Math.round(value * factor))])) as typeof COUNTS_AT_SCALE_10
}

// Deterministic, not random: the same `scale` always builds the same
// shape (counts, how recipes and dishes share sub-recipes), so a failing
// budget reproduces rather than flaking. IDs are still fresh UUIDs each
// run — tests never share a tenant.
export async function buildPerfFixture(db: Database, scale: number): Promise<PerfFixture> {
  const counts = countsFor(scale)
  const { businessId: tenantId, storeId } = await createBusinessWithFirstStore(db, {
    businessName: `Perf scale ${scale}`,
    timezone: 'America/New_York',
    storeName: 'Main',
  })

  const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Perf Supplier' }).returning()
  const [channel] = await db.insert(channels).values({ tenantId, key: 'perf-channel', nameZh: '测试渠道' }).returning()
  const channelId = channel!.id

  // Ingredients: all the same unit, so every recipe line and quote is
  // compatible without needing a conversion — the fixture stresses query
  // count, not unit-conversion correctness (that's cost.test.ts's job).
  const ingredientIds = Array.from({ length: counts.ingredients }, () => randomUUID())
  await db.insert(ingredients).values(ingredientIds.map((id, i) => ({ id, tenantId, nameZh: `原料${i + 1}`, baseUnit: 'g' })))

  // Quotes: a little price history per ingredient (quotes.length >
  // ingredients.length), exactly one `preferred` per ingredient — the
  // newest one, same convention cost.ts's own comment on `quotes` states.
  const quoteRows: (typeof quotes.$inferInsert)[] = []
  const preferredSet = new Set<number>()
  for (let i = 0; i < counts.quotes; i++) {
    const ingredientIndex = i % ingredientIds.length
    preferredSet.add(ingredientIndex)
  }
  for (let i = 0; i < counts.quotes; i++) {
    const ingredientIndex = i % ingredientIds.length
    const isLastForThisIngredient = i + ingredientIds.length >= counts.quotes
    quoteRows.push({
      tenantId,
      ingredientId: ingredientIds[ingredientIndex]!,
      supplierId: supplier!.id,
      pricePerUnit: '0.05',
      unit: 'g',
      preferred: isLastForThisIngredient,
      quotedAt: new Date(2026, 0, 1 + (i % 300)),
    })
  }
  await db.insert(quotes).values(quoteRows)

  // A handful of shared sub-recipes (the "江西腌萝卜" pattern): several
  // dishes' own recipes reference the same one, so a cache that doesn't
  // share across dishes re-reads it once per dish instead of once total.
  const sharedSubRecipeCount = Math.max(2, Math.round(counts.dishes * 0.08))
  const sharedSubRecipeIds = Array.from({ length: sharedSubRecipeCount }, () => randomUUID())
  await db.insert(recipes).values(sharedSubRecipeIds.map((id, i) => ({ id, tenantId, nameZh: `共享半成品${i + 1}`, yieldQty: '10', yieldUnit: 'g' })))
  await db.insert(recipeLines).values(
    sharedSubRecipeIds.flatMap((recipeId, i) => [
      { tenantId, recipeId, ingredientId: ingredientIds[i % ingredientIds.length]!, quantity: '5', unit: 'g' },
      { tenantId, recipeId, ingredientId: ingredientIds[(i + 1) % ingredientIds.length]!, quantity: '5', unit: 'g' },
    ]),
  )

  // One recipe per (non-combo) dish, each with two of its own ingredient
  // lines plus one line into a shared sub-recipe.
  const dishIds = Array.from({ length: counts.dishes }, () => randomUUID())
  const dishRecipeIds = dishIds.map(() => randomUUID())
  await db.insert(recipes).values(dishRecipeIds.map((id, i) => ({ id, tenantId, nameZh: `菜谱${i + 1}`, yieldQty: '1', yieldUnit: 'serving' })))
  await db.insert(recipeLines).values(
    dishRecipeIds.flatMap((recipeId, i) => [
      { tenantId, recipeId, ingredientId: ingredientIds[i % ingredientIds.length]!, quantity: '100', unit: 'g' },
      { tenantId, recipeId, ingredientId: ingredientIds[(i + 7) % ingredientIds.length]!, quantity: '50', unit: 'g' },
      { tenantId, recipeId, subRecipeId: sharedSubRecipeIds[i % sharedSubRecipeIds.length]!, quantity: '20', unit: 'g' },
    ]),
  )
  await db.insert(dishes).values(dishIds.map((id, i) => ({ id, tenantId, nameZh: `菜品${i + 1}`, recipeId: dishRecipeIds[i]!, price: '12.00' })))

  // Combos: a dish made of two others, sold at its own price (no recipe).
  const comboIds = Array.from({ length: counts.combos }, () => randomUUID())
  await db.insert(dishes).values(comboIds.map((id, i) => ({ id, tenantId, nameZh: `套餐${i + 1}`, price: '20.00' })))
  await db.insert(dishComponents).values(
    comboIds.flatMap((comboId, i) => [
      { tenantId, dishId: comboId, componentDishId: dishIds[i % dishIds.length]! },
      { tenantId, dishId: comboId, componentDishId: dishIds[(i + 1) % dishIds.length]! },
    ]),
  )

  // Option groups on a third of the dishes, for "dish cost and options".
  const optionGroupCount = Math.max(2, Math.round(counts.dishes * 0.05))
  const groupIds = Array.from({ length: optionGroupCount }, () => randomUUID())
  await db.insert(optionGroups).values(groupIds.map((id, i) => ({ id, tenantId, nameZh: `选项组${i + 1}`, minChoices: '0' })))
  const optionIds: string[] = []
  const optionRows: (typeof options.$inferInsert)[] = []
  for (const groupId of groupIds) {
    for (let j = 0; j < 3; j++) {
      const optionId = randomUUID()
      optionIds.push(optionId)
      optionRows.push({ id: optionId, tenantId, optionGroupId: groupId, nameZh: `选项${j + 1}`, isDefault: j === 0 })
    }
  }
  await db.insert(options).values(optionRows)
  await db.insert(optionChanges).values(
    optionIds.map((optionId, i) => ({ tenantId, optionId, addIngredientId: ingredientIds[i % ingredientIds.length]!, quantity: '10', unit: 'g' })),
  )
  const dishesWithOptions = dishIds.filter((_, i) => i % 3 === 0)
  await db.insert(dishOptionGroups).values(dishesWithOptions.map((dishId, i) => ({ tenantId, dishId, optionGroupId: groupIds[i % groupIds.length]! })))

  // Pending changes: a third first channel prices (dish_price, "needs
  // your OK"), a third first option prices, the rest plain ingredient
  // edits — just volume for Home's overall pending count.
  const pendingRows: (typeof changeRecords.$inferInsert)[] = []
  const third = Math.floor(counts.pendingChanges / 3)
  for (let i = 0; i < third; i++) {
    const dishId = dishIds[i % dishIds.length]!
    pendingRows.push({
      tenantId,
      entityTypeKey: 'dish_price',
      rowId: randomUUID(),
      operation: 'create',
      patch: { dish_id: dishId, channel_id: channelId, price: '15.00', effective_at: '2026-12-20' },
      riskTier: 'confirm',
      status: 'pending',
      proposedBy: 'perf-fixture',
    })
  }
  for (let i = 0; i < third; i++) {
    const optionId = optionIds[i % optionIds.length]!
    pendingRows.push({
      tenantId,
      entityTypeKey: 'option_price',
      rowId: randomUUID(),
      operation: 'create',
      patch: { option_id: optionId, channel_id: channelId, price: '2.00', effective_at: '2026-12-20' },
      riskTier: 'confirm',
      status: 'pending',
      proposedBy: 'perf-fixture',
    })
  }
  for (let i = pendingRows.length; i < counts.pendingChanges; i++) {
    pendingRows.push({
      tenantId,
      entityTypeKey: 'ingredient',
      rowId: ingredientIds[i % ingredientIds.length]!,
      operation: 'update',
      patch: { allergens: ['soy'] },
      riskTier: 'confirm',
      status: 'pending',
      proposedBy: 'perf-fixture',
    })
  }
  await db.insert(changeRecords).values(pendingRows)

  // Orders: most lines matched to a dish; a few left raw-text-only, for
  // Home's "unmatched order lines" count.
  const orderIds = Array.from({ length: counts.orders }, () => randomUUID())
  await db.insert(orders).values(orderIds.map((id, i) => ({ id, tenantId, channelId, storeId, orderedAt: new Date(2026, 11, 1 + (i % 28), i % 24) })))
  await db.insert(orderLines).values(
    orderIds.flatMap((orderId, i) => {
      const matched = i % 20 !== 0
      const dishId = matched ? dishIds[i % dishIds.length]! : null
      return [{ tenantId, orderId, dishId, rawText: matched ? null : '未识别的菜品', quantity: '1', unitPrice: '12.00', lineTotal: '12.00' }]
    }),
  )

  // A modest batch of uploaded files, for the Import page — not one of
  // the backlog's own scaled counts, just enough rows to be non-trivial.
  const fileCount = Math.max(2, Math.round(scale * 2))
  await db.insert(rawFiles).values(
    Array.from({ length: fileCount }, (_, i) => ({
      tenantId,
      kind: 'link' as const,
      originalName: `报表${i + 1}.xlsx`,
      mimeType: 'text/uri-list',
      url: `https://example.test/report-${i + 1}`,
    })),
  )

  return { tenantId, storeId, channelId, dishIds, comboIds, ingredientIds, optionIds }
}
