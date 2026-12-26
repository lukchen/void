import { eq } from 'drizzle-orm'
import { initialiseBusiness } from '../business/service.js'
import { businesses, memberships, stores, users } from './business-schema.js'
import { catalogEntityTypes, catalogFields } from './catalog-schema.js'
import { db, pool } from './client.js'
import { channels, dishes, expenses, ingredients, orders, quotes, recipeLines, recipes, suppliers } from './core-schema.js'
import { features } from './features-schema.js'
import { outputs } from './outputs-schema.js'
import { importRunRows, importRuns } from './import-schema.js'
import { provenance, rawFiles } from './provenance-schema.js'
import { triggerFirings, triggers } from './triggers-schema.js'
import { entityAliases, entityEmbeddings } from './vector-schema.js'
import { views } from './views-schema.js'
import { changeRecords } from './writer-schema.js'

// A fixed, well-known tenant so the seed is idempotent (re-running it wipes
// and rebuilds the same tenant) and so the testing instructions don't need
// a freshly generated id every time.
export const NOODLEFAN_TENANT_ID = '11111111-1111-1111-1111-111111111111'

// Fixed too (item 3.6), so re-running the seed can find and replace the
// same owner row rather than hitting users_email_unique on the second run.
export const NOODLEFAN_OWNER_EMAIL = 'owner@noodlefan.local'
const NOODLEFAN_OWNER_PASSWORD = 'change-me-noodlefan'

// Mirrors the canonical NoodleFan fixtures already used throughout Stage 1
// (tests/core-tables.test.ts): 牛腩 quoted by five suppliers, 江西腌萝卜's
// yield loss and brine ratios, 台北卤肉饭's one-pot-yields-20-servings. This
// is representative seed data, not a digitized copy of NoodleFan's actual
// paper records -- invoice/report ingestion is Stage 2+ (plan/backlog.md's
// "Stage 1 is explicitly NOT" list), so there's nothing to ingest from yet.
async function wipeTenant(tenantId: string) {
  await db.delete(entityAliases).where(eq(entityAliases.tenantId, tenantId))
  await db.delete(entityEmbeddings).where(eq(entityEmbeddings.tenantId, tenantId))
  await db.delete(outputs).where(eq(outputs.tenantId, tenantId))
  await db.delete(triggerFirings).where(eq(triggerFirings.tenantId, tenantId))
  await db.delete(triggers).where(eq(triggers.tenantId, tenantId))
  await db.delete(views).where(eq(views.tenantId, tenantId))
  await db.delete(features).where(eq(features.tenantId, tenantId))
  await db.delete(changeRecords).where(eq(changeRecords.tenantId, tenantId))
  await db.delete(orders).where(eq(orders.tenantId, tenantId))
  await db.delete(quotes).where(eq(quotes.tenantId, tenantId))
  await db.delete(recipeLines).where(eq(recipeLines.tenantId, tenantId))
  await db.delete(dishes).where(eq(dishes.tenantId, tenantId))
  await db.delete(recipes).where(eq(recipes.tenantId, tenantId))
  await db.delete(ingredients).where(eq(ingredients.tenantId, tenantId))
  await db.delete(suppliers).where(eq(suppliers.tenantId, tenantId))
  await db.delete(channels).where(eq(channels.tenantId, tenantId))
  await db.delete(expenses).where(eq(expenses.tenantId, tenantId))
  await db.delete(importRunRows).where(eq(importRunRows.tenantId, tenantId))
  await db.delete(importRuns).where(eq(importRuns.tenantId, tenantId))
  await db.delete(provenance).where(eq(provenance.tenantId, tenantId))
  await db.delete(rawFiles).where(eq(rawFiles.tenantId, tenantId))
  await db.delete(catalogFields).where(eq(catalogFields.tenantId, tenantId))
  await db.delete(catalogEntityTypes).where(eq(catalogEntityTypes.tenantId, tenantId))
  // Item 3.6: the business/store/owner layer initialiseBusiness creates.
  // The owner `users` row isn't tenant-scoped (a user can belong to more
  // than one business), so it's found by the seed's own fixed email
  // instead of by tenantId, same reasoning as NOODLEFAN_OWNER_EMAIL.
  await db.delete(memberships).where(eq(memberships.tenantId, tenantId))
  await db.delete(stores).where(eq(stores.tenantId, tenantId))
  await db.delete(businesses).where(eq(businesses.id, tenantId))
  await db.delete(users).where(eq(users.email, NOODLEFAN_OWNER_EMAIL))
}

async function seed() {
  const tenantId = NOODLEFAN_TENANT_ID
  await wipeTenant(tenantId)

  // initialiseBusiness normally assigns its own random business id;
  // passing businessId pins it to the seed's fixed, well-known tenant
  // instead, so re-running the seed always rebuilds the same tenant.
  const { storeId } = await initialiseBusiness(db, {
    businessId: tenantId,
    businessName: '粉面王 NoodleFan',
    timezone: 'America/New_York',
    storeName: '主店',
    storeTimezone: 'America/New_York',
    ownerEmail: NOODLEFAN_OWNER_EMAIL,
    ownerPassword: NOODLEFAN_OWNER_PASSWORD,
    ownerName: 'NoodleFan Owner',
  })

  const [beefBrisket, daikon, water, rockSugar, salt, vinegar, porkBelly, soySauce, riceCake] = await db
    .insert(ingredients)
    .values([
      { tenantId, nameZh: '牛腩', nameEn: 'beef brisket', baseUnit: 'lb' },
      { tenantId, nameZh: '白萝卜', nameEn: 'daikon radish', baseUnit: 'g' },
      { tenantId, nameZh: '水', nameEn: 'water', baseUnit: 'g' },
      { tenantId, nameZh: '冰糖', nameEn: 'rock sugar', baseUnit: 'g' },
      { tenantId, nameZh: '盐', nameEn: 'salt', baseUnit: 'g' },
      { tenantId, nameZh: '白醋', nameEn: 'white vinegar', baseUnit: 'g' },
      { tenantId, nameZh: '五花肉', nameEn: 'pork belly', baseUnit: 'g' },
      { tenantId, nameZh: '酱油', nameEn: 'soy sauce', baseUnit: 'ml', allergens: ['soy', 'wheat'] },
      { tenantId, nameZh: '年糕', nameEn: 'rice cake', baseUnit: 'g' },
    ])
    .returning()
  if (!beefBrisket || !daikon || !water || !rockSugar || !salt || !vinegar || !porkBelly || !soySauce || !riceCake) {
    throw new Error('ingredient seed insert failed')
  }

  const [usFoods, restaurantDepot, sysco, dingHo, localFarm] = await db
    .insert(suppliers)
    .values([
      { tenantId, name: 'US Foods' },
      { tenantId, name: 'Restaurant Depot' },
      { tenantId, name: 'Sysco' },
      { tenantId, name: 'Ding Ho Foods' },
      { tenantId, name: 'Local Farm Co-op' },
    ])
    .returning()
  if (!usFoods || !restaurantDepot || !sysco || !dingHo || !localFarm) throw new Error('supplier seed insert failed')

  const quotedAt = new Date('2026-12-01T09:00:00Z')
  await db.insert(quotes).values([
    // The canonical quote sheet: 牛腩 resolves to $3.46/lb, the preferred
    // quote among five suppliers.
    { tenantId, ingredientId: beefBrisket.id, supplierId: usFoods.id, pricePerUnit: '3.89', unit: 'lb', preferred: false, quotedAt },
    { tenantId, ingredientId: beefBrisket.id, supplierId: restaurantDepot.id, pricePerUnit: '3.72', unit: 'lb', preferred: false, quotedAt },
    { tenantId, ingredientId: beefBrisket.id, supplierId: sysco.id, pricePerUnit: '3.95', unit: 'lb', preferred: false, quotedAt },
    { tenantId, ingredientId: beefBrisket.id, supplierId: dingHo.id, pricePerUnit: '3.46', unit: 'lb', preferred: true, quotedAt },
    { tenantId, ingredientId: beefBrisket.id, supplierId: localFarm.id, pricePerUnit: '4.10', unit: 'lb', preferred: false, quotedAt },
    { tenantId, ingredientId: porkBelly.id, supplierId: usFoods.id, pricePerUnit: '2.95', unit: 'lb', preferred: true, quotedAt },
    { tenantId, ingredientId: riceCake.id, supplierId: localFarm.id, pricePerUnit: '1.10', unit: 'lb', preferred: true, quotedAt },
    { tenantId, ingredientId: daikon.id, supplierId: dingHo.id, pricePerUnit: '0.65', unit: 'lb', preferred: true, quotedAt },
    { tenantId, ingredientId: soySauce.id, supplierId: sysco.id, pricePerUnit: '4.20', unit: 'gal', preferred: true, quotedAt },
  ])

  const [pickledRadish, friedRiceCakeRecipe, braisedPorkRiceRecipe] = await db
    .insert(recipes)
    .values([
      // 江西腌萝卜 — yield loss and brine ratios.
      { tenantId, nameZh: '江西腌萝卜', nameEn: 'Jiangxi pickled radish', yieldQty: '6500', yieldUnit: 'g' },
      { tenantId, nameZh: '招牌江西炒年糕', nameEn: 'signature Jiangxi stir-fried rice cake', yieldQty: '1', yieldUnit: 'serving' },
      // 台北卤肉饭 — one pot yields 20 servings.
      { tenantId, nameZh: '台北卤肉饭', nameEn: 'Taipei braised pork rice', yieldQty: '20', yieldUnit: 'serving' },
    ])
    .returning()
  if (!pickledRadish || !friedRiceCakeRecipe || !braisedPorkRiceRecipe) throw new Error('recipe seed insert failed')

  await db.insert(recipeLines).values([
    { tenantId, recipeId: pickledRadish.id, ingredientId: daikon.id, quantity: '6500', unit: 'g' },
    { tenantId, recipeId: pickledRadish.id, ingredientId: water.id, quantity: '4875', unit: 'g' },
    { tenantId, recipeId: pickledRadish.id, ingredientId: rockSugar.id, quantity: '780', unit: 'g' },
    { tenantId, recipeId: pickledRadish.id, ingredientId: salt.id, quantity: '195', unit: 'g' },
    { tenantId, recipeId: pickledRadish.id, ingredientId: vinegar.id, quantity: '1950', unit: 'g' },
    { tenantId, recipeId: friedRiceCakeRecipe.id, ingredientId: riceCake.id, quantity: '300', unit: 'g' },
    { tenantId, recipeId: friedRiceCakeRecipe.id, subRecipeId: pickledRadish.id, quantity: '200', unit: 'g' },
    { tenantId, recipeId: braisedPorkRiceRecipe.id, ingredientId: porkBelly.id, quantity: '2000', unit: 'g' },
    { tenantId, recipeId: braisedPorkRiceRecipe.id, ingredientId: soySauce.id, quantity: '300', unit: 'ml' },
  ])

  await db.insert(dishes).values([
    { tenantId, nameZh: '招牌江西炒年糕', nameEn: 'signature Jiangxi stir-fried rice cake', recipeId: friedRiceCakeRecipe.id, price: '12.00' },
    { tenantId, nameZh: '台北卤肉饭', nameEn: 'Taipei braised pork rice', recipeId: braisedPorkRiceRecipe.id, price: '13.50' },
  ])

  const [dineIn, meituan, eleme] = await db
    .insert(channels)
    .values([
      { tenantId, key: 'dine_in', nameZh: '堂食', nameEn: 'dine-in' },
      { tenantId, key: 'meituan', nameZh: '美团外卖', nameEn: 'Meituan delivery' },
      { tenantId, key: 'eleme', nameZh: '饿了么', nameEn: 'Ele.me delivery' },
    ])
    .returning()
  if (!dineIn || !meituan || !eleme) throw new Error('channel seed insert failed')

  await db.insert(orders).values([
    { tenantId, storeId, channelId: dineIn.id, orderedAt: new Date('2026-12-20T12:05:00Z') },
    { tenantId, storeId, channelId: dineIn.id, orderedAt: new Date('2026-12-20T18:40:00Z') },
    { tenantId, storeId, channelId: meituan.id, orderedAt: new Date('2026-12-21T11:50:00Z') },
    { tenantId, storeId, channelId: eleme.id, orderedAt: new Date('2026-12-21T19:10:00Z') },
    { tenantId, storeId, channelId: meituan.id, orderedAt: new Date('2026-12-22T12:30:00Z') },
  ])

  await db.insert(expenses).values([
    { tenantId, storeId, category: 'rent', amount: '4500.00', incurredAt: new Date('2026-12-01T00:00:00Z') },
    { tenantId, storeId, category: 'utilities', amount: '680.00', incurredAt: new Date('2026-12-01T00:00:00Z') },
    { tenantId, storeId, category: 'payroll', amount: '9800.00', incurredAt: new Date('2026-12-15T00:00:00Z') },
  ])

  console.log(`Seeded NoodleFan fixture data for tenant ${tenantId}`)
  console.log(`Use this as the "x-tenant-id" header when calling the generated tools (GET /tools, POST /tools/:name).`)
}

await seed()
await pool.end()
