import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ensureLocalOwnerUser, pickSingleRealOwner } from '../src/auth/local-owner.js'
import { db, pool } from '../src/db/client.js'

const OWNER_A = { id: 'a', email: 'a@test.local', name: null, locale: 'en' }
const OWNER_B = { id: 'b', email: 'b@test.local', name: null, locale: 'en' }

describe('item 3.18 — pickSingleRealOwner', () => {
  test('no rows at all → null, nothing to act as', () => {
    expect(pickSingleRealOwner([])).toBeNull()
  })

  test('exactly one owner → that owner', () => {
    expect(pickSingleRealOwner([OWNER_A])).toEqual(OWNER_A)
  })

  test('the same owner twice (two owner memberships) still counts as one', () => {
    expect(pickSingleRealOwner([OWNER_A, { ...OWNER_A }])).toEqual(OWNER_A)
  })

  test('two distinct owners → null, ambiguous — fall back to requiring login rather than guessing', () => {
    expect(pickSingleRealOwner([OWNER_A, OWNER_B])).toBeNull()
  })
})

describe('item 3.18 — ensureLocalOwnerUser', () => {
  beforeAll(async () => {
    await migrate(db, { migrationsFolder: './drizzle' })
  })

  afterAll(async () => {
    await pool.end()
  })

  test('is idempotent — a second call returns the same sentinel row', async () => {
    const first = await ensureLocalOwnerUser(db)
    const second = await ensureLocalOwnerUser(db)
    expect(second).toBe(first)
  })
})
