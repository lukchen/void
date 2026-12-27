import { afterEach, describe, expect, test, vi } from 'vitest'

// Item 3.27: automated tests must never run against DATABASE_URL, the
// real database — see src/env.ts. These exercise that guarantee directly,
// rather than only trusting that every other test file happens to import
// src/db/client.ts (and so src/env.ts) the same way.
describe('item 3.27 — tests never run against the real database', () => {
  afterEach(() => {
    vi.resetModules()
  })

  test('the effective DATABASE_URL under a test run is TEST_DATABASE_URL, never DATABASE_URL', async () => {
    const { env } = await import('../src/env.js')
    expect(process.env.TEST_DATABASE_URL).toBeTruthy()
    expect(env.DATABASE_URL).toBe(process.env.TEST_DATABASE_URL)
    expect(env.DATABASE_URL).not.toBe(process.env.DATABASE_URL)
  })

  test('refuses to start at all if TEST_DATABASE_URL is ever set to the same database as DATABASE_URL', async () => {
    const original = process.env.TEST_DATABASE_URL
    process.env.TEST_DATABASE_URL = process.env.DATABASE_URL
    try {
      vi.resetModules()
      await expect(import('../src/env.js')).rejects.toThrow(/must not be the same database/)
    } finally {
      process.env.TEST_DATABASE_URL = original
    }
  })

})
