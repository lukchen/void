import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

// Item 3.6 (3.9 is where this actually gets checked, at login): a
// standard slow hash, per the backlog's own wording. `scrypt` is built
// into Node — no new dependency to justify for the one thing this needs.
const KEY_LENGTH = 64

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const derivedKey = scryptSync(password, salt, KEY_LENGTH)
  return `${salt.toString('hex')}:${derivedKey.toString('hex')}`
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [saltHex, keyHex] = storedHash.split(':')
  if (!saltHex || !keyHex) return false

  const salt = Buffer.from(saltHex, 'hex')
  const expectedKey = Buffer.from(keyHex, 'hex')
  const actualKey = scryptSync(password, salt, expectedKey.length)
  return actualKey.length === expectedKey.length && timingSafeEqual(actualKey, expectedKey)
}
