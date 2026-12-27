// Migrates the test database, never the real one. Setting VITEST here
// (before anything else loads) makes src/env.ts resolve its exported
// DATABASE_URL to TEST_DATABASE_URL — see that file's own comment — so
// this can reuse src/db/migrate.ts's logic unchanged instead of
// duplicating the drizzle-migrate boilerplate against a second connection.
process.env.VITEST = 'true'
await import('../src/db/migrate.js')
