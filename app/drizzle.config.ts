import 'dotenv/config'
import { defineConfig } from 'drizzle-kit'

// drizzle-kit loads this file itself (via its own CJS transpiler), so it
// can't follow the ESM import graph through src/env.ts — this stays a
// standalone check instead of sharing that module.
const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is not set')

export default defineConfig({
  dialect: 'postgresql',
  // Listed directly, not via src/db/schema.ts: drizzle-kit loads this
  // config through its own CJS transform, which can't follow schema.ts's
  // `export * from './x.js'` re-exports the way tsx/Node ESM can at
  // runtime.
  schema: [
    './src/db/business-schema.ts',
    './src/db/catalog-schema.ts',
    './src/db/core-schema.ts',
    './src/db/provenance-schema.ts',
    './src/db/writer-schema.ts',
    './src/db/graph-schema.ts',
    './src/db/features-schema.ts',
    './src/db/views-schema.ts',
    './src/db/triggers-schema.ts',
    './src/db/outputs-schema.ts',
    './src/db/vector-schema.ts',
    './src/db/import-schema.ts',
  ],
  out: './drizzle',
  dbCredentials: { url: databaseUrl },
})
