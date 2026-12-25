import { describe, expect, test } from 'vitest'
import { hashPassword, verifyPassword } from '../src/auth/password.js'

describe('password hashing (item 3.6)', () => {
  test('verifies the correct password and rejects a wrong one', () => {
    const hash = hashPassword('correct horse battery staple')
    expect(verifyPassword('correct horse battery staple', hash)).toBe(true)
    expect(verifyPassword('wrong password', hash)).toBe(false)
  })

  test('never stores the password itself', () => {
    const hash = hashPassword('correct horse battery staple')
    expect(hash).not.toContain('correct horse battery staple')
  })

  test('two hashes of the same password differ (random salt)', () => {
    const first = hashPassword('same password')
    const second = hashPassword('same password')
    expect(first).not.toBe(second)
    expect(verifyPassword('same password', first)).toBe(true)
    expect(verifyPassword('same password', second)).toBe(true)
  })

  test('rejects a malformed stored hash instead of throwing', () => {
    expect(verifyPassword('anything', 'not-a-real-hash')).toBe(false)
  })
})
