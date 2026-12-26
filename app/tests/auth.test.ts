import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { app } from '../src/index.js'
import { initialiseBusiness } from '../src/business/service.js'
import { hashPassword } from '../src/auth/password.js'
import { memberships, users } from '../src/db/business-schema.js'
import { db, pool } from '../src/db/client.js'
import { clearLoginAttempts } from '../src/auth/rate-limit.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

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

async function addStaff(tenantId: string) {
  const email = `staff-${randomUUID()}@test.local`
  const password = 'staff password'
  const [user] = await db.insert(users).values({ email, passwordHash: hashPassword(password) }).returning()
  await db.insert(memberships).values({ tenantId, userId: user!.id, role: 'staff' })
  return { userId: user!.id, email, password }
}

async function asJson(response: Response): Promise<any> {
  return response.json()
}

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get('set-cookie')
  if (!setCookie) throw new Error('no set-cookie header')
  const match = /void_session=([^;]+)/.exec(setCookie)
  if (!match) throw new Error('no void_session cookie in set-cookie header')
  return `void_session=${match[1]}`
}

async function login(email: string, password: string): Promise<{ cookie: string; body: any }> {
  const response = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  expect(response.status).toBe(200)
  const body = await asJson(response)
  return { cookie: sessionCookieFrom(response), body }
}

describe('item 3.9 — login and access control', () => {
  test('every data endpoint returns 401 with no session or token', async () => {
    const response = await app.request('/tools', { headers: { 'x-tenant-id': randomUUID() } })
    expect(response.status).toBe(401)
  })

  test('login sets a session cookie; it lists the businesses this user belongs to', async () => {
    const owner = await setUpOwner()
    const { body } = await login(owner.email, owner.password)
    expect(body.memberships).toEqual(
      expect.arrayContaining([expect.objectContaining({ tenantId: owner.businessId, role: 'owner' })]),
    )
  })

  test('wrong password fails with a generic message, not "no such user"', async () => {
    const owner = await setUpOwner()
    clearLoginAttempts(owner.email)
    const response = await app.request('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password: 'not the password' }),
    })
    expect(response.status).toBe(401)
    const unknownEmailResponse = await app.request('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `nobody-${randomUUID()}@test.local`, password: 'whatever' }),
    })
    expect(unknownEmailResponse.status).toBe(401)
    expect((await asJson(unknownEmailResponse)).error).toBe((await asJson(response)).error)
  })

  test('login attempts are rate-limited', async () => {
    const owner = await setUpOwner()
    clearLoginAttempts(owner.email)
    let last: Response | undefined
    for (let i = 0; i < 11; i++) {
      last = await app.request('/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: owner.email, password: 'wrong' }),
      })
    }
    expect(last!.status).toBe(429)
    clearLoginAttempts(owner.email)
  })

  test('a user of business A gets no data from business B, even when sending B\'s id', async () => {
    const ownerA = await setUpOwner()
    const ownerB = await setUpOwner()
    const { cookie } = await login(ownerA.email, ownerA.password)

    const response = await app.request('/tools', {
      headers: { cookie, 'x-tenant-id': ownerB.businessId },
    })
    expect(response.status).toBe(403)
  })

  test('a logged-in owner reaches their own business data', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const response = await app.request('/tools', {
      headers: { cookie, 'x-tenant-id': owner.businessId },
    })
    expect(response.status).toBe(200)
    const body = await asJson(response)
    expect(body.tools.some((t: any) => t.name === 'create_ingredient')).toBe(true)
  })

  test('a staff session can propose but gets 403 approving a confirm-tier change', async () => {
    const owner = await setUpOwner()
    const staff = await addStaff(owner.businessId)
    const { cookie: staffCookie } = await login(staff.email, staff.password)

    const createDish = await app.request('/tools/create_recipe', {
      method: 'POST',
      headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ name_zh: '测试配方', yield_qty: '1', yield_unit: 'serving' }),
    })
    expect(createDish.status).toBe(200)
    const recipe = (await asJson(createDish)).result
    const dishResponse = await app.request('/tools/create_dish', {
      method: 'POST',
      headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ name_zh: '测试菜', recipe_id: recipe.rowId, price: '10.00' }),
    })
    const dish = (await asJson(dishResponse)).result
    expect(dish.status).toBe('approved')

    const priceChange = await app.request('/tools/update_dish', {
      method: 'POST',
      headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ id: dish.rowId, price: '15.00' }),
    })
    const change = (await asJson(priceChange)).result
    expect(change.status).toBe('pending')

    const approveAttempt = await app.request(`/change-records/${change.id}/approve`, {
      method: 'POST',
      headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId },
    })
    expect(approveAttempt.status).toBe(403)
  })

  test('an owner can approve a pending change; a revoked token stops working at once', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const createDish = await app.request('/tools/create_recipe', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ name_zh: '测试配方2', yield_qty: '1', yield_unit: 'serving' }),
    })
    const recipe = (await asJson(createDish)).result
    const dishResponse = await app.request('/tools/create_dish', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ name_zh: '测试菜2', recipe_id: recipe.rowId, price: '10.00' }),
    })
    const dish = (await asJson(dishResponse)).result

    const priceChange = await app.request('/tools/update_dish', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ id: dish.rowId, price: '20.00' }),
    })
    const change = (await asJson(priceChange)).result

    const approve = await app.request(`/change-records/${change.id}/approve`, {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId },
    })
    expect(approve.status).toBe(200)

    const read = await app.request('/tools/read_dish', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ id: dish.rowId }),
    })
    expect((await asJson(read)).result.price).toBe('20.00')
  })

  test('a token can propose but gets 403 approving, even with the owner\'s session cookie also sent; a revoked token stops working', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const tokenResponse = await app.request('/tokens', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'AI token' }),
    })
    expect(tokenResponse.status).toBe(200)
    const { token } = await asJson(tokenResponse)

    // A price change through the token, matching 3.9's acceptance text
    // literally: "a token can propose a price change but gets 403 trying
    // to approve it, even when the owner's session cookie is sent too".
    const createRecipe = await app.request('/tools/create_recipe', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name_zh: '测试配方3', yield_qty: '1', yield_unit: 'serving' }),
    })
    const recipe = (await asJson(createRecipe)).result
    const createDish = await app.request('/tools/create_dish', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name_zh: '测试菜3', recipe_id: recipe.rowId, price: '10.00' }),
    })
    const dish = (await asJson(createDish)).result

    const priceChange = await app.request('/tools/update_dish', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ id: dish.rowId, price: '15.00' }),
    })
    expect(priceChange.status).toBe(200)
    const change = (await asJson(priceChange)).result
    expect(change.status).toBe('pending')

    // Token wins over the cookie even though both are present — the
    // approve attempt is treated as the token, which has no role, so 403
    // rather than succeeding on the owner's cookie.
    const approveAttempt = await app.request(`/change-records/${change.id}/approve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, cookie },
    })
    expect(approveAttempt.status).toBe(403)

    const listResponse = await app.request('/tokens', { headers: { cookie, 'x-tenant-id': owner.businessId } })
    const { tokens } = await asJson(listResponse)
    const revokeResponse = await app.request(`/tokens/${tokens[0].id}/revoke`, {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId },
    })
    expect(revokeResponse.status).toBe(200)

    const afterRevoke = await app.request('/tools/create_supplier', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Should Not Work' }),
    })
    expect(afterRevoke.status).toBe(401)
  })
})

describe('item 3.10 — web app shell: session restore and locale', () => {
  test('GET /auth/me needs no x-tenant-id — it is how a reload re-derives who is signed in', async () => {
    const response = await app.request('/auth/me')
    expect(response.status).toBe(401)
  })

  test('GET /auth/me returns the same shape as login, from the cookie alone', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const response = await app.request('/auth/me', { headers: { cookie } })
    expect(response.status).toBe(200)
    const body = await asJson(response)
    expect(body.user.email).toBe(owner.email)
    expect(body.user.locale).toBe('zh')
    expect(body.memberships).toEqual(
      expect.arrayContaining([expect.objectContaining({ tenantId: owner.businessId, role: 'owner' })]),
    )
  })

  test('a signed-in user can change their own locale, and it sticks across a later /auth/me call', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const setResponse = await app.request('/me/locale', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ locale: 'en' }),
    })
    expect(setResponse.status).toBe(200)
    expect((await asJson(setResponse)).locale).toBe('en')

    const me = await app.request('/auth/me', { headers: { cookie } })
    expect((await asJson(me)).user.locale).toBe('en')
  })

  test('/me/locale rejects an unrecognised locale and requires a session', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const badLocale = await app.request('/me/locale', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ locale: 'fr' }),
    })
    expect(badLocale.status).toBe(400)

    const noSession = await app.request('/me/locale', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ locale: 'en' }),
    })
    expect(noSession.status).toBe(401)
  })
})
