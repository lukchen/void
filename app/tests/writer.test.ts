import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { dishes, ingredients, recipes } from '../src/db/schema.js'
import { Writer, WriterError } from '../src/writer/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerCoreEntityTypes(catalog)
  const writer = new Writer(db, tenantId, catalog)
  return { tenantId, catalog, writer }
}

describe('pending queue, confirmation and undo', () => {
  test('an AI-initiated new ingredient appears immediately (low risk auto-approves)', async () => {
    const { tenantId, writer } = await setUpTenant()

    const record = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'create',
      patch: { name_zh: '香菜', name_en: 'cilantro', base_unit: 'g' },
      proposedBy: 'ai',
    })

    expect(record.status).toBe('approved')
    expect(record.riskTier).toBe('auto')

    const [row] = await db.select().from(ingredients).where(eq(ingredients.id, record.rowId))
    expect(row?.tenantId).toBe(tenantId)
    expect(row?.nameZh).toBe('香菜')
  })

  test('an AI-initiated price change on 招牌江西炒年糕 sits in pending and does not affect any read until approved', async () => {
    const { tenantId, writer } = await setUpTenant()

    const [recipe] = await db
      .insert(recipes)
      .values({ tenantId, nameZh: '招牌江西炒年糕', nameEn: 'signature Jiangxi stir-fried rice cake', yieldQty: '1', yieldUnit: 'serving' })
      .returning()
    if (!recipe) throw new Error('insert failed')
    const [dish] = await db
      .insert(dishes)
      .values({ tenantId, nameZh: '招牌江西炒年糕', nameEn: 'signature Jiangxi stir-fried rice cake', recipeId: recipe.id, price: '12.00' })
      .returning()
    if (!dish) throw new Error('insert failed')

    const record = await writer.propose({
      entityTypeKey: 'dish',
      operation: 'update',
      rowId: dish.id,
      patch: { price: '15.00' },
      proposedBy: 'ai',
    })

    expect(record.status).toBe('pending')
    expect(record.riskTier).toBe('confirm')
    expect(record.previousValues).toEqual({ price: '12.00' })

    const [stillOld] = await db.select().from(dishes).where(eq(dishes.id, dish.id))
    expect(stillOld?.price).toBe('12.00')

    const approved = await writer.approve(record.id, 'owner:庄太太')
    expect(approved.status).toBe('approved')

    const [nowNew] = await db.select().from(dishes).where(eq(dishes.id, dish.id))
    expect(nowNew?.price).toBe('15.00')

    const undone = await writer.undo(approved.id, 'owner:庄太太')
    expect(undone.operation).toBe('undo')
    expect(undone.undoes).toBe(approved.id)

    const [restored] = await db.select().from(dishes).where(eq(dishes.id, dish.id))
    expect(restored?.price).toBe('12.00')

    const history = await writer.history('dish', dish.id)
    expect(history).toHaveLength(2)
    expect(history[0]?.id).toBe(approved.id)
    expect(history[0]?.status).toBe('undone')
    expect(history[1]?.id).toBe(undone.id)
    expect(history[1]?.operation).toBe('undo')
  })

  test('rejecting a pending change never applies it', async () => {
    const { tenantId, writer } = await setUpTenant()

    const [recipe] = await db
      .insert(recipes)
      .values({ tenantId, nameZh: '测试菜', nameEn: 'test dish', yieldQty: '1', yieldUnit: 'serving' })
      .returning()
    if (!recipe) throw new Error('insert failed')
    const [dish] = await db
      .insert(dishes)
      .values({ tenantId, nameZh: '测试菜', nameEn: 'test dish', recipeId: recipe.id, price: '10.00' })
      .returning()
    if (!dish) throw new Error('insert failed')

    const record = await writer.propose({
      entityTypeKey: 'dish',
      operation: 'update',
      rowId: dish.id,
      patch: { price: '999.00' },
      proposedBy: 'ai',
    })

    const rejected = await writer.reject(record.id, 'owner:庄太太')
    expect(rejected.status).toBe('rejected')

    const [unchanged] = await db.select().from(dishes).where(eq(dishes.id, dish.id))
    expect(unchanged?.price).toBe('10.00')
  })

  test('changing allergens on an existing ingredient also waits for confirmation', async () => {
    const { tenantId, writer } = await setUpTenant()

    const [ingredient] = await db
      .insert(ingredients)
      .values({ tenantId, nameZh: '花生', nameEn: 'peanut', baseUnit: 'g', allergens: [] })
      .returning()
    if (!ingredient) throw new Error('insert failed')

    const record = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'update',
      rowId: ingredient.id,
      patch: { allergens: ['peanut'] },
      proposedBy: 'ai',
    })

    expect(record.status).toBe('pending')
    expect(record.riskTier).toBe('confirm')
  })

  test('approving or rejecting a change that is not pending fails clearly', async () => {
    const { writer } = await setUpTenant()

    const record = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'create',
      patch: { name_zh: '葱', name_en: 'scallion', base_unit: 'g' },
      proposedBy: 'ai',
    })

    await expect(writer.approve(record.id, 'owner')).rejects.toThrow(WriterError)
    await expect(writer.reject(record.id, 'owner')).rejects.toThrow(WriterError)
  })

  test('a caller-flagged low-confidence create lands in pending even though the entity type is auto (item 3.4)', async () => {
    const { writer } = await setUpTenant()

    const confident = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'create',
      patch: { name_zh: '确信食材', name_en: 'confident ingredient', base_unit: 'g' },
      proposedBy: 'ai',
    })
    expect(confident.status).toBe('approved')
    expect(confident.riskReasons).toBeNull()

    const uncertain = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'create',
      patch: { name_zh: '不确定食材', name_en: 'uncertain ingredient', base_unit: 'g' },
      proposedBy: 'ai',
      lowConfidence: true,
      confidenceNote: 'OCR confidence 42%',
    })
    expect(uncertain.status).toBe('pending')
    expect(uncertain.riskTier).toBe('confirm')
    expect(uncertain.riskReasons).toEqual(['caller_flagged_low_confidence', 'caller_note: OCR confidence 42%'])
  })

  test('low-confidence never relaxes a field the catalog already marks confirm', async () => {
    const { tenantId, writer } = await setUpTenant()

    const [ingredient] = await db
      .insert(ingredients)
      .values({ tenantId, nameZh: '虾', nameEn: 'shrimp', baseUnit: 'g', allergens: [] })
      .returning()
    if (!ingredient) throw new Error('insert failed')

    // lowConfidence is false/omitted here — the catalog's own 'confirm'
    // tier on `allergens` is reason enough on its own.
    const record = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'update',
      rowId: ingredient.id,
      patch: { allergens: ['shellfish'] },
      proposedBy: 'ai',
    })
    expect(record.status).toBe('pending')
    expect(record.riskReasons).toEqual(['catalog_risk_tier'])

    // Both reasons fire at once when a confirm-tier field is also
    // flagged low-confidence — neither reason is lost.
    const both = await writer.propose({
      entityTypeKey: 'ingredient',
      operation: 'update',
      rowId: ingredient.id,
      patch: { allergens: ['shellfish', 'peanut'] },
      proposedBy: 'ai',
      lowConfidence: true,
    })
    expect(both.riskReasons).toEqual(['catalog_risk_tier', 'caller_flagged_low_confidence'])
  })

  test('risk tiers come from the catalog, not from code', async () => {
    const { catalog } = await setUpTenant()

    const ingredient = await catalog.getEntityType('ingredient')
    expect(ingredient?.createRiskTier).toBe('auto')
    const allergensField = ingredient?.fields.find((f) => f.key === 'allergens')
    expect(allergensField?.riskTier).toBe('confirm')

    const dish = await catalog.getEntityType('dish')
    const priceField = dish?.fields.find((f) => f.key === 'price')
    expect(priceField?.riskTier).toBe('confirm')
    const nameField = dish?.fields.find((f) => f.key === 'name_zh')
    expect(nameField?.riskTier).toBe('auto')
  })
})

// Item 3.47: the AI taking back its own pending proposal.
describe('withdraw', () => {
  test('withdraws a pending change proposed by the same caller, never applying it', async () => {
    const { tenantId, writer } = await setUpTenant()
    const [recipe] = await db.insert(recipes).values({ tenantId, nameZh: '测试菜', nameEn: 'test dish', yieldQty: '1', yieldUnit: 'serving' }).returning()
    if (!recipe) throw new Error('insert failed')
    const [dish] = await db.insert(dishes).values({ tenantId, nameZh: '测试菜', nameEn: 'test dish', recipeId: recipe.id, price: '10.00' }).returning()
    if (!dish) throw new Error('insert failed')

    const record = await writer.propose({ entityTypeKey: 'dish', operation: 'update', rowId: dish.id, patch: { price: '12.00' }, proposedBy: 'local-ai' })
    expect(record.status).toBe('pending')

    const withdrawn = await writer.withdraw(record.id, 'local-ai')
    expect(withdrawn.status).toBe('withdrawn')
    expect(withdrawn.decidedBy).toBe('local-ai')

    const [stillOld] = await db.select().from(dishes).where(eq(dishes.id, dish.id))
    expect(stillOld?.price).toBe('10.00')
  })

  test('refuses to withdraw a change proposed by someone else', async () => {
    const { tenantId, writer } = await setUpTenant()
    const [ingredient] = await db.insert(ingredients).values({ tenantId, nameEn: 'placeholder', baseUnit: 'g' }).returning()
    if (!ingredient) throw new Error('insert failed')
    const record = await writer.propose({ entityTypeKey: 'ingredient', operation: 'update', rowId: ingredient.id, patch: { allergens: ['nuts'] }, proposedBy: 'local-ai' })

    await expect(writer.withdraw(record.id, 'other-ai')).rejects.toThrow(WriterError)

    const stillPending = await writer.get(record.id)
    expect(stillPending?.status).toBe('pending')
  })

  test('refuses to withdraw a change that already left pending', async () => {
    const { tenantId, writer } = await setUpTenant()
    const [ingredient] = await db.insert(ingredients).values({ tenantId, nameEn: 'placeholder', baseUnit: 'g' }).returning()
    if (!ingredient) throw new Error('insert failed')
    const record = await writer.propose({ entityTypeKey: 'ingredient', operation: 'update', rowId: ingredient.id, patch: { allergens: ['nuts'] }, proposedBy: 'local-ai' })
    await writer.approve(record.id, 'owner:庄太太')

    await expect(writer.withdraw(record.id, 'local-ai')).rejects.toThrow(WriterError)
  })
})
