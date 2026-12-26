import { createHash, randomBytes } from 'node:crypto'

// Shared by session cookies and API tokens (item 3.9): both are a
// high-entropy opaque secret the holder presents, and a hash of it is all
// that's ever stored — unlike a password (auth/password.ts's scrypt),
// nothing here needs to be slow, since there's no human-guessable
// keyspace to defend against.
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}
