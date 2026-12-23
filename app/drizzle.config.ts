import 'dotenv/config'
import { defineConfig } from 'drizzle-kit'

// drizzle-kit loads this file itself (via its own CJS transpiler), so it
// can't follow the ESM import graph through src/env.ts — this stays a
// standalone check instead of sharing that module.
const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is not set')

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: databaseUrl },
})
