import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { initialiseBusiness } from '../src/business/service.js'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { dishes, ingredients, quotes, recipeLines, recipes, suppliers } from '../src/db/schema.js'
import { listEntityRows } from '../src/entities/service.js'
import { app } from '../src/index.js'
import { Provenance } from '../src/provenance/service.js'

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
  return { tenantId, catalog }
}

async function seedIngredients(tenantId: string) {
  return db
    .insert(ingredients)
    .values([
      { tenantId, nameZh: '花生', nameEn: 'peanut', baseUnit: 'g' },
      { tenantId, nameZh: '牛腩', nameEn: 'beef brisket', baseUnit: 'lb' },
      { tenantId, nameZh: '生抽', nameEn: 'soy sauce', baseUnit: 'ml' },
    ])
    .returning()
}

async function setUpOwner() {
  const email = `owner-${randomUUID()}@test.local`
  const password = 'correct horse battery staple'
  const result = await initialiseBusiness(db, {
    businessName: 'Test Co',
    timezone: 'America/New_York',
    storeName: 'Main',
    ownerEmail: email,
    ownerPassword: password,
  })
  return { ...result, email, password }
}

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get('set-cookie')
  if (!setCookie) throw new Error('no set-cookie header')
  const match = /void_session=([^;]+)/.exec(setCookie)
  if (!match) throw new Error('no void_session cookie in set-cookie header')
  return `void_session=${match[1]}`
}

async function login(email: string, password: string): Promise<string> {
  const response = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  expect(response.status).toBe(200)
  return sessionCookieFrom(response)
}

async function setUpAuthedTenant() {
  const owner = await setUpOwner()
  const cookie = await login(owner.email, owner.password)
  return { tenantId: owner.businessId, cookie }
}

describe('listEntityRows (item 3.14): the human-facing counterpart to search_<entity>', () => {
  test('partial match, in either language, against name-shaped fields', async () => {
    const { tenantId, catalog } = await setUpTenant()
    await seedIngredients(tenantId)
    const ingredientType = (await catalog.getEntityType('ingredient'))!

    const byZh = await listEntityRows(db, tenantId, ingredientType, { query: '牛', limit: 50, offset: 0 })
    expect(byZh.rows).toHaveLength(1)
    expect(byZh.rows[0]?.nameEn).toBe('beef brisket')

    const byEn = await listEntityRows(db, tenantId, ingredientType, { query: 'soy', limit: 50, offset: 0 })
    expect(byEn.rows).toHaveLength(1)
    expect(byEn.rows[0]?.nameZh).toBe('生抽')
  })

  test('real offset-based pagination with a total count', async () => {
    const { tenantId, catalog } = await setUpTenant()
    await seedIngredients(tenantId)
    const ingredientType = (await catalog.getEntityType('ingredient'))!

    const page1 = await listEntityRows(db, tenantId, ingredientType, { limit: 2, offset: 0, sortKey: 'name_en' })
    const page2 = await listEntityRows(db, tenantId, ingredientType, { limit: 2, offset: 2, sortKey: 'name_en' })
    expect(page1.total).toBe(3)
    expect(page1.rows).toHaveLength(2)
    expect(page2.rows).toHaveLength(1)
    expect([...page1.rows, ...page2.rows].map((r) => r.nameEn)).toEqual(['beef brisket', 'peanut', 'soy sauce'])
  })

  test('an exact-match filter still narrows rows, same as search_<entity>', async () => {
    const { tenantId, catalog } = await setUpTenant()
    const [peanut] = await seedIngredients(tenantId)
    const supplier = (await db.insert(suppliers).values({ tenantId, name: 'Ding Ho Foods' }).returning())[0]!
    await db.insert(quotes).values({ tenantId, ingredientId: peanut!.id, supplierId: supplier.id, pricePerUnit: '2.00', unit: 'lb', quotedAt: new Date() })
    const quoteType = (await catalog.getEntityType('quote'))!

    const { rows, total } = await listEntityRows(db, tenantId, quoteType, { filters: { ingredient_id: peanut!.id }, limit: 50, offset: 0 })
    expect(total).toBe(1)
    expect(rows[0]?.ingredientId).toBe(peanut!.id)
  })

  test('an entity type with no name-shaped field is still listable — a query is simply ignored', async () => {
    const { tenantId, catalog } = await setUpTenant()
    const [peanut] = await seedIngredients(tenantId)
    const supplier = (await db.insert(suppliers).values({ tenantId, name: 'Ding Ho Foods' }).returning())[0]!
    await db.insert(quotes).values({ tenantId, ingredientId: peanut!.id, supplierId: supplier.id, pricePerUnit: '2.00', unit: 'lb', quotedAt: new Date() })
    const quoteType = (await catalog.getEntityType('quote'))!

    const { rows } = await listEntityRows(db, tenantId, quoteType, { query: 'anything', limit: 50, offset: 0 })
    expect(rows).toHaveLength(1)
  })
})

describe('HTTP: GET /catalog/entity-types (item 3.14)', () => {
  test('lists every registered entity type with its fields — the generic frontend table/form needs no code change per entity type', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const response = await app.request('/catalog/entity-types', { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { result: Array<{ key: string; fields: Array<{ key: string }> }> }
    const ingredient = body.result.find((e) => e.key === 'ingredient')
    expect(ingredient).toBeDefined()
    expect(ingredient!.fields.map((f) => f.key)).toEqual(expect.arrayContaining(['name_zh', 'name_en', 'base_unit']))
  })
})

describe('HTTP: GET /entities/:entityTypeKey (item 3.14)', () => {
  test('partial match + pagination over the real HTTP endpoint', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    await seedIngredients(tenantId)

    const response = await app.request('/entities/ingredient?q=%E7%89%9B&limit=10&offset=0', {
      headers: { cookie, 'x-tenant-id': tenantId },
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { result: Array<{ nameEn: string }>; total: number }
    expect(body.total).toBe(1)
    expect(body.result[0]?.nameEn).toBe('beef brisket')
  })

  test('an exact-match filter query param, e.g. a recipe\'s own lines', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const recipe = (await db.insert(recipes).values({ tenantId, nameEn: 'test recipe', yieldQty: '1', yieldUnit: 'serving' }).returning())[0]!
    const otherRecipe = (await db.insert(recipes).values({ tenantId, nameEn: 'other recipe', yieldQty: '1', yieldUnit: 'serving' }).returning())[0]!
    const [peanut] = await seedIngredients(tenantId)
    await db.insert(recipeLines).values([
      { tenantId, recipeId: recipe.id, ingredientId: peanut!.id, quantity: '10', unit: 'g' },
      { tenantId, recipeId: otherRecipe.id, ingredientId: peanut!.id, quantity: '20', unit: 'g' },
    ])

    const response = await app.request(`/entities/recipe_line?recipe_id=${recipe.id}`, { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { result: Array<{ quantity: string }>; total: number }
    expect(body.total).toBe(1)
    expect(body.result[0]?.quantity).toBe('10')
  })

  test('404 for an unknown entity type, 400 for an unknown filter field', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const notFound = await app.request('/entities/not_a_real_entity_type', { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(notFound.status).toBe(404)

    const badFilter = await app.request('/entities/ingredient?no_such_field=x', { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(badFilter.status).toBe(400)
  })
})

describe('HTTP: GET /recipes/:id/scale (item 3.14)', () => {
  test('scales a recipe to an arbitrary target quantity', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const [peanut] = await seedIngredients(tenantId)
    const recipe = (await db.insert(recipes).values({ tenantId, nameEn: 'peanut batch', yieldQty: '100', yieldUnit: 'g' }).returning())[0]!
    await db.insert(recipeLines).values({ tenantId, recipeId: recipe.id, ingredientId: peanut!.id, quantity: '50', unit: 'g' })

    const response = await app.request(`/recipes/${recipe.id}/scale?quantity=200&unit=g`, { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { result: Array<{ ingredientId: string; quantity: string }> }
    expect(body.result).toEqual([{ ingredientId: peanut!.id, quantity: '100', unit: 'g' }])
  })

  test('missing quantity/unit is a 400, not a 500', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const response = await app.request(`/recipes/${randomUUID()}/scale`, { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(response.status).toBe(400)
  })
})

describe('HTTP: GET /dishes/:id/cost (item 3.14)', () => {
  test('a dish\'s current cost, broken down line by line', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const [peanut] = await seedIngredients(tenantId)
    const supplier = (await db.insert(suppliers).values({ tenantId, name: 'Ding Ho Foods' }).returning())[0]!
    await db.insert(quotes).values({ tenantId, ingredientId: peanut!.id, supplierId: supplier.id, pricePerUnit: '2.00', unit: 'g', preferred: true, quotedAt: new Date() })
    const recipe = (await db.insert(recipes).values({ tenantId, nameEn: 'peanut dish recipe', yieldQty: '1', yieldUnit: 'serving' }).returning())[0]!
    await db.insert(recipeLines).values({ tenantId, recipeId: recipe.id, ingredientId: peanut!.id, quantity: '3', unit: 'g' })
    const dish = (await db.insert(dishes).values({ tenantId, nameZh: '花生菜', nameEn: 'peanut dish', recipeId: recipe.id, price: '8.00' }).returning())[0]!

    const response = await app.request(`/dishes/${dish.id}/cost`, { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { result: { totalCost: string; lines: Array<{ ingredientId: string; lineCost: string }> } }
    expect(body.result.totalCost).toBe('6')
    expect(body.result.lines).toHaveLength(1)
    expect(body.result.lines[0]?.ingredientId).toBe(peanut!.id)
  })

  // "A dish whose cost cannot be computed must say which ingredient has
  // no quote" — an answer marked incomplete (item 3.34), not a 500.
  test('a dish with a missing quote is marked incomplete, naming the ingredient', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const [peanut] = await seedIngredients(tenantId)
    const recipe = (await db.insert(recipes).values({ tenantId, nameEn: 'unquoted recipe', yieldQty: '1', yieldUnit: 'serving' }).returning())[0]!
    await db.insert(recipeLines).values({ tenantId, recipeId: recipe.id, ingredientId: peanut!.id, quantity: '3', unit: 'g' })
    const dish = (await db.insert(dishes).values({ tenantId, nameZh: '没报价菜', nameEn: 'unquoted dish', recipeId: recipe.id, price: '8.00' }).returning())[0]!

    const response = await app.request(`/dishes/${dish.id}/cost`, { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ result: { complete: false, totalCost: null, missing: [{ kind: 'quote', name: '花生 / peanut' }] } })
  })
})

describe('HTTP: GET /provenance/:id and /provenance/:id/file (item 3.14)', () => {
  test('metadata without the raw bytes, plus a separate route for the bytes themselves', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const provenance = new Provenance(db, tenantId)
    const content = Buffer.from('settlement sheet contents')
    const rawFile = await provenance.storeRawFile({ kind: 'platform_report', originalName: 'sheet.csv', mimeType: 'text/csv', content })
    const record = await provenance.recordFromRawFile({ rawFileId: rawFile.id, locator: 'row 3' })

    const metaResponse = await app.request(`/provenance/${record.id}`, { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(metaResponse.status).toBe(200)
    const meta = (await metaResponse.json()) as { result: { source: string; rawFile?: { originalName: string; content?: unknown } } }
    expect(meta.result.source).toBe('raw_file')
    expect(meta.result.rawFile?.originalName).toBe('sheet.csv')
    expect(meta.result.rawFile?.content).toBeUndefined()

    const fileResponse = await app.request(`/provenance/${record.id}/file`, { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(fileResponse.status).toBe(200)
    expect(fileResponse.headers.get('content-type')).toBe('text/csv')
    const bytes = Buffer.from(await fileResponse.arrayBuffer())
    expect(bytes.toString()).toBe('settlement sheet contents')
  })
})
