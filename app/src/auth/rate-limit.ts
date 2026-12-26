// Item 3.9: "login attempts rate-limited". Keyed by email, not IP — this
// is a single long-running process (the stack's own choice, not
// serverless), so an in-memory window is enough for now and needs no
// second datastore; a multi-instance deployment would need to move this
// into Postgres, but that's not today's architecture.
const WINDOW_MS = 15 * 60 * 1000
const MAX_ATTEMPTS = 10

const failures = new Map<string, number[]>()

function recentFailures(email: string, now: number): number[] {
  return (failures.get(email) ?? []).filter((at) => now - at < WINDOW_MS)
}

export function isLoginRateLimited(email: string, now = Date.now()): boolean {
  return recentFailures(email, now).length >= MAX_ATTEMPTS
}

export function recordFailedLogin(email: string, now = Date.now()): void {
  failures.set(email, [...recentFailures(email, now), now])
}

export function clearLoginAttempts(email: string): void {
  failures.delete(email)
}
