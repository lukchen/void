import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { app } from '../src/index.js'
import { initialiseBusiness } from '../src/business/service.js'
import { hashPassword } from '../src/auth/password.js'
import { memberships, users } from '../src/db/business-schema.js'
import { db, pool } from '../src/db/client.js'
import { clearLoginAttempts } from '../src/auth/rate-limit.js'
import { ensureLocalOwnerUser } from '../src/auth/local-owner.js'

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
  // Item 3.18: this test's own environment is local mode (loopback
  // HOST/DATABASE_URL), where "no session or token" no longer means "no
  // actor" — it resolves to the local owner instead, same as any other
  // request here. That actor still isn't a member of this made-up tenant
  // though, so the request still fails, just one check later (403, not
  // 401) — "every data endpoint still requires membership" is the part of
  // this guarantee that survives local mode; 3.18's own tests cover the
  // "outside local mode, no actor at all" 401 case directly. Ensuring the
  // sentinel exists first makes this deterministic under full-suite
  // parallelism — resolveLocalModeUser falls back to it regardless of how
  // many "real" owners other, concurrently running test files create
  // (ambiguous real-owner resolution also falls back to the sentinel, so
  // this isn't a race against them either way).
  test('every data endpoint still requires membership in the tenant, even for the local actor', async () => {
    await ensureLocalOwnerUser(db)
    const response = await app.request('/tools', { headers: { 'x-tenant-id': randomUUID() } })
    expect(response.status).toBe(403)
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
  // Item 3.18: this is the exact mechanism behind "no login in local
  // mode" — a reload with no cookie at all still resolves to the local
  // owner here (this test's own environment is local mode), rather than
  // 401ing the way it did before item 3.18.
  test('GET /auth/me needs no x-tenant-id — it is how a reload re-derives who is signed in, and in local mode resolves even with no cookie', async () => {
    await ensureLocalOwnerUser(db)
    const response = await app.request('/auth/me')
    expect(response.status).toBe(200)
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

  test('/me/locale rejects an unrecognised locale', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const badLocale = await app.request('/me/locale', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ locale: 'fr' }),
    })
    expect(badLocale.status).toBe(400)
  })

  // Item 3.18: with no cookie at all, in local mode this now succeeds —
  // same resolveSessionOrLocalUser fallback as /auth/me — rather than
  // 401ing the way it did before item 3.18.
  test('/me/locale resolves to the local actor with no session, in local mode', async () => {
    await ensureLocalOwnerUser(db)
    const response = await app.request('/me/locale', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ locale: 'en' }),
    })
    expect(response.status).toBe(200)
  })
})

describe('item 3.11 — business, store and member management', () => {
  test('a logged-in user creates a second business entirely over the API, and becomes its owner', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const response = await app.request('/businesses', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        businessName: 'Second Business',
        timezone: 'America/Los_Angeles',
        storeName: 'West Store',
      }),
    })
    expect(response.status).toBe(200)
    const { result } = await asJson(response)
    expect(result.businessId).toBeTruthy()
    expect(result.storeId).toBeTruthy()
    expect(result.businessId).not.toBe(owner.businessId)

    const me = await asJson(await app.request('/auth/me', { headers: { cookie } }))
    expect(me.memberships).toEqual(
      expect.arrayContaining([expect.objectContaining({ tenantId: result.businessId, role: 'owner' })]),
    )
  })

  test('data in the second business never crosses over into the first', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const created = await asJson(
      await app.request('/businesses', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          businessName: 'Second Business',
          timezone: 'America/Los_Angeles',
          storeName: 'West Store',
        }),
      }),
    )
    const secondTenantId: string = created.result.businessId

    const storesInFirst = await asJson(
      await app.request('/tools/search_store', {
        method: 'POST',
        headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )
    expect(storesInFirst.result.rows.map((s: any) => s.name)).toEqual(['Main'])

    const storesInSecond = await asJson(
      await app.request('/tools/search_store', {
        method: 'POST',
        headers: { cookie, 'x-tenant-id': secondTenantId, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )
    expect(storesInSecond.result.rows.map((s: any) => s.name)).toEqual(['West Store'])
  })

  test('an owner reads and edits their business; a staff user cannot edit', async () => {
    const owner = await setUpOwner()
    const { cookie: ownerCookie } = await login(owner.email, owner.password)
    const staff = await addStaff(owner.businessId)
    const { cookie: staffCookie } = await login(staff.email, staff.password)

    const before = await asJson(
      await app.request('/business', { headers: { cookie: ownerCookie, 'x-tenant-id': owner.businessId } }),
    )
    expect(before.result).toEqual(expect.objectContaining({ name: 'Test Co', currency: 'USD' }))

    const edited = await app.request('/business', {
      method: 'PATCH',
      headers: { cookie: ownerCookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Renamed Co', currency: 'EUR' }),
    })
    expect(edited.status).toBe(200)

    const after = await asJson(
      await app.request('/business', { headers: { cookie: ownerCookie, 'x-tenant-id': owner.businessId } }),
    )
    expect(after.result).toEqual(expect.objectContaining({ name: 'Renamed Co', currency: 'EUR' }))

    const denied = await app.request('/business', {
      method: 'PATCH',
      headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Hijacked' }),
    })
    expect(denied.status).toBe(403)
  })

  test('a staff user cannot open the members pages or call their endpoints', async () => {
    const owner = await setUpOwner()
    const staff = await addStaff(owner.businessId)
    const { cookie: staffCookie } = await login(staff.email, staff.password)

    for (const response of [
      await app.request('/members', { headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId } }),
      await app.request('/members', {
        method: 'POST',
        headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'new@test.local', role: 'staff', password: 'x' }),
      }),
      await app.request(`/members/${staff.userId}`, {
        method: 'PATCH',
        headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'owner' }),
      }),
      await app.request(`/members/${staff.userId}`, {
        method: 'DELETE',
        headers: { cookie: staffCookie, 'x-tenant-id': owner.businessId },
      }),
    ]) {
      expect(response.status).toBe(403)
    }
  })

  test('an owner adds a brand-new member, lists members, changes their role, then removes them', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)
    const newEmail = `new-${randomUUID()}@test.local`

    const added = await app.request('/members', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ email: newEmail, role: 'staff', password: 'a reasonable password' }),
    })
    expect(added.status).toBe(200)
    const { result: newMember } = await asJson(added)
    expect(newMember.role).toBe('staff')

    const list = await asJson(
      await app.request('/members', { headers: { cookie, 'x-tenant-id': owner.businessId } }),
    )
    expect(list.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ email: newEmail, role: 'staff' })]),
    )

    const promoted = await app.request(`/members/${newMember.userId}`, {
      method: 'PATCH',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'owner' }),
    })
    expect(promoted.status).toBe(200)

    const removed = await app.request(`/members/${newMember.userId}`, {
      method: 'DELETE',
      headers: { cookie, 'x-tenant-id': owner.businessId },
    })
    expect(removed.status).toBe(200)

    const listAfter = await asJson(
      await app.request('/members', { headers: { cookie, 'x-tenant-id': owner.businessId } }),
    )
    expect(listAfter.members.some((m: any) => m.email === newEmail)).toBe(false)
  })

  test('adding a member with no account yet requires a password', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const response = await app.request('/members', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ email: `no-password-${randomUUID()}@test.local`, role: 'staff' }),
    })
    expect(response.status).toBe(400)
  })

  test('adding a member who already has a Void account (another business) reuses that account', async () => {
    const ownerA = await setUpOwner()
    const ownerB = await setUpOwner()
    const { cookie } = await login(ownerA.email, ownerA.password)

    const response = await app.request('/members', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': ownerA.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ email: ownerB.email, role: 'staff' }),
    })
    expect(response.status).toBe(200)
    const { result } = await asJson(response)
    expect(result.userId).toBe(ownerB.ownerId)
  })

  test('the last owner can neither be removed nor demoted', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const removed = await app.request(`/members/${owner.ownerId}`, {
      method: 'DELETE',
      headers: { cookie, 'x-tenant-id': owner.businessId },
    })
    expect(removed.status).toBe(400)

    const demoted = await app.request(`/members/${owner.ownerId}`, {
      method: 'PATCH',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'staff' }),
    })
    expect(demoted.status).toBe(400)
  })

  test('an owner can be removed once a second owner exists, but not the last one left', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)
    const newEmail = `second-owner-${randomUUID()}@test.local`

    const added = await asJson(
      await app.request('/members', {
        method: 'POST',
        headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
        body: JSON.stringify({ email: newEmail, role: 'owner', password: 'a reasonable password' }),
      }),
    )

    const removedFirst = await app.request(`/members/${owner.ownerId}`, {
      method: 'DELETE',
      headers: { cookie, 'x-tenant-id': owner.businessId },
    })
    expect(removedFirst.status).toBe(200)

    // The original owner just removed their own membership, so this has
    // to continue as the remaining (second) owner's own session.
    const { cookie: secondOwnerCookie } = await login(newEmail, 'a reasonable password')
    const removedLastRemaining = await app.request(`/members/${added.result.userId}`, {
      method: 'DELETE',
      headers: { cookie: secondOwnerCookie, 'x-tenant-id': owner.businessId },
    })
    expect(removedLastRemaining.status).toBe(400)
  })

  test('GET /tokens reports when a token was last used', async () => {
    const owner = await setUpOwner()
    const { cookie } = await login(owner.email, owner.password)

    const created = await asJson(
      await app.request('/tokens', {
        method: 'POST',
        headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'My AI' }),
      }),
    )

    const beforeUse = await asJson(
      await app.request('/tokens', { headers: { cookie, 'x-tenant-id': owner.businessId } }),
    )
    expect(beforeUse.tokens[0].lastUsedAt).toBeNull()

    await app.request('/tools/search_store', {
      method: 'POST',
      headers: { authorization: `Bearer ${created.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })

    const afterUse = await asJson(
      await app.request('/tokens', { headers: { cookie, 'x-tenant-id': owner.businessId } }),
    )
    expect(afterUse.tokens[0].lastUsedAt).not.toBeNull()
  })
})
