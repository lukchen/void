import { afterAll, expect, test } from 'vitest'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { db, pool } from '../src/db/client.js'

afterAll(async () => {
  await pool.end()
})

test('migrates and reads a numeric value back as an exact string', async () => {
  await migrate(db, { migrationsFolder: './drizzle' })

  const result = await pool.query<{ value: string }>("select 3.46::numeric as value")

  expect(result.rows[0]?.value).toBe('3.46')
})

test('pgvector and age extensions are enabled', async () => {
  const result = await pool.query<{ extname: string }>(
    "select extname from pg_extension where extname in ('vector', 'age') order by extname",
  )

  expect(result.rows.map((r) => r.extname)).toEqual(['age', 'vector'])
})
