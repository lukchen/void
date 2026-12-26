import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { initialiseBusiness } from '../src/business/service.js'
import { db, pool } from '../src/db/client.js'
import { needsSetupFromCount, performSetup, SetupError } from '../src/setup/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

describe('item 3.18 — needsSetupFromCount', () => {
  test('zero real businesses means setup is still needed', () => {
    expect(needsSetupFromCount(0)).toBe(true)
  })

  test('any real business means setup is already done', () => {
    expect(needsSetupFromCount(1)).toBe(false)
    expect(needsSetupFromCount(42)).toBe(false)
  })
})

// This repo's test suite runs every file against one shared, live
// Postgres database with no truncation between files (see
// tests/business.test.ts's own random-email convention) — by the time any
// one test file runs, `businesses` is essentially never actually down to
// "only the seed tenant", since other files freely create real ones with
// no cleanup. There is no reliable way to assert the "zero real
// businesses → performSetup succeeds" direction here without depending on
// test file execution order or deleting rows other, possibly-concurrent,
// test files depend on. Logged to plan/backlog.md's Unsorted; the happy
// path (business+store+catalog creation) is covered by business.test.ts's
// existing coverage of createBusinessWithFirstStore (which performSetup
// delegates to unchanged), and by manual verification.
describe('item 3.18 — performSetup', () => {
  test('refuses once any real (non-seed) business exists', async () => {
    await initialiseBusiness(db, {
      businessName: 'Already Set Up Co',
      timezone: 'America/New_York',
      storeName: 'Main',
      ownerEmail: `already-set-up-${randomUUID()}@test.local`,
      ownerPassword: 'irrelevant',
    })

    await expect(
      performSetup(db, { businessName: 'Second Co', storeName: 'Main', timezone: 'America/New_York' }),
    ).rejects.toThrow(SetupError)
  })
})
