import 'dotenv/config'
import pg from 'pg'

const { Client } = pg

// Item 3.27: `npm test` must never run against DATABASE_URL, the real
// database — it gets its own, named by TEST_DATABASE_URL. Postgres' own
// POSTGRES_DB env var (docker-compose.yml) only auto-creates DATABASE_URL's
// database on the container's first boot, not this one, so it has to be
// created here instead. Assumes the Postgres *server* is already reachable
// (the `premigrate:test` hook runs ensure-db.mjs first) — this only adds
// the one database this server is still missing.
const testDatabaseUrl = process.env.TEST_DATABASE_URL

if (!testDatabaseUrl) {
  console.error('TEST_DATABASE_URL is not set in .env — see .env.example. Tests need their own database, never DATABASE_URL.')
  process.exit(1)
}

function identity(url) {
  const u = new URL(url)
  return `${u.hostname}:${u.port || '5432'}${u.pathname}`
}

if (process.env.DATABASE_URL && identity(testDatabaseUrl) === identity(process.env.DATABASE_URL)) {
  console.error('TEST_DATABASE_URL must not be the same database as DATABASE_URL — tests would run directly against real data.')
  process.exit(1)
}

const testDbName = new URL(testDatabaseUrl).pathname.replace(/^\//, '')

// Connects to Postgres' own always-present `postgres` database, never the
// target one — you can't CREATE DATABASE from inside the database you're
// creating.
const adminUrl = new URL(testDatabaseUrl)
adminUrl.pathname = '/postgres'

const client = new Client({ connectionString: adminUrl.toString() })
await client.connect()
try {
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [testDbName])
  if (rowCount === 0) {
    // Database names can't be parameterized in CREATE DATABASE; testDbName
    // only ever comes from this project's own .env, never from user input.
    await client.query(`CREATE DATABASE "${testDbName}"`)
    console.log(`created test database "${testDbName}"`)
  }
} finally {
  await client.end()
}
