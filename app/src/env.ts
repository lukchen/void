import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { config } from 'dotenv'
import { z } from 'zod'

// Item 3.19: `dotenv/config`'s default behaviour loads `.env` relative to
// `process.cwd()` — fine for every script in this repo, which is always
// run from `app/`, but not for `src/mcp/stdio.ts`, which a desktop AI app
// spawns with its own cwd (its own app directory, not this one). Resolved
// from this file's own location instead, so it finds the same `.env`
// regardless of who started the process or from where.
config({ path: join(dirname(fileURLToPath(import.meta.url)), '../.env') })

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  // Item 3.27: a separate database, on the same Postgres server, that
  // `npm test` uses instead of DATABASE_URL — so an automated test run
  // can never touch real business data. Optional in the schema itself
  // (nothing outside a test run needs it), but effectively required
  // under Vitest and checked below, as loud as possible, against ever
  // being set to the same database as DATABASE_URL.
  TEST_DATABASE_URL: z.string().url().optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  // Item 3.9: "the server listens on 127.0.0.1 by default; other
  // interfaces are an explicit setting" — there's no auth on the TCP
  // listener itself, only on the HTTP layer above it, so binding wider
  // than loopback has to be something a deployer opts into, not the
  // default.
  HOST: z.string().min(1).default('127.0.0.1'),
  // Item 1.7 — entity resolution needs real cross-lingual embeddings
  // (牛腩 ↔ "beef brisket" share no characters); OpenAI is the provider
  // decided on 2026-12-25 (plan/history.md). Optional here — most of the
  // app (migrations, every other test) has no reason to need it — src/
  // vector/service.ts throws its own clear error if it's missing exactly
  // when something tries to call OpenAI without it. Preprocessed because
  // an unset env var doesn't always arrive as `undefined` — CI's runner
  // presents it as `""` even though the workflow never sets it — and `""`
  // should mean "not provided" here just as much as `undefined` does.
  OPENAI_API_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(1).optional()),
})

const parsed = envSchema.parse(process.env)

function isSameDatabase(a: string, b: string): boolean {
  const ua = new URL(a)
  const ub = new URL(b)
  return ua.hostname === ub.hostname && (ua.port || '5432') === (ub.port || '5432') && ua.pathname === ub.pathname
}

// Checked unconditionally, not just under Vitest: a misconfigured
// TEST_DATABASE_URL should stop `npm run dev` from starting too, rather
// than silently leaving the next `npm test` free to run straight against
// real data.
if (parsed.TEST_DATABASE_URL && isSameDatabase(parsed.DATABASE_URL, parsed.TEST_DATABASE_URL)) {
  throw new Error(
    'TEST_DATABASE_URL must not be the same database as DATABASE_URL — tests would run directly against your real data. Point it at a different database name (e.g. void_test) instead.',
  )
}

// Vitest sets this on every worker process it starts. Overriding the
// *effective* DATABASE_URL here — rather than requiring every test file
// or script to import TEST_DATABASE_URL explicitly — means src/db/client.ts
// and everything built on it (migrate.ts, every test's `db`) transparently
// talks to the test database with no code change anywhere else; a test run
// can reach the real database only if someone bypasses this module
// entirely and opens a connection by hand.
const isTestRun = process.env.VITEST === 'true'

if (isTestRun && !parsed.TEST_DATABASE_URL) {
  throw new Error(
    'TEST_DATABASE_URL is not set — tests must never run against DATABASE_URL, your real database. Set it in .env (see .env.example).',
  )
}

export const env = {
  ...parsed,
  DATABASE_URL: isTestRun && parsed.TEST_DATABASE_URL ? parsed.TEST_DATABASE_URL : parsed.DATABASE_URL,
}
