// Item 3.52: `npm run perf` — a developer-run before/after check, timing
// and query-counting the same endpoints the CI query-count suite covers
// (tests/performance.test.ts), against the same test database tests use.
//
// Setting VITEST here, before anything imports src/env.ts, makes this
// script resolve TEST_DATABASE_URL exactly as a real Vitest worker would
// (src/env.ts swaps DATABASE_URL to it only when this flag is set) — this
// script never touches the real database, even run by hand outside
// Vitest.
process.env.VITEST = 'true'

import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { CostCache } from '../src/blocks/cost-cache.js'
import { calculateDishCost } from '../src/blocks/dish-cost.js'
import { listDishOptions } from '../src/blocks/dish-options.js'
import { reviewFirstPrices } from '../src/blocks/price-review.js'
import { salesSummary } from '../src/blocks/sales.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { getImportFiles } from '../src/import/service.js'
import { buildPerfFixture } from '../src/lib/perf-fixture.js'
import { trackQueries } from '../src/lib/query-tracking.js'
import { getNeededAttention } from '../src/overview/service.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'

// Target on a normal PC: a page's data within 1s, a write within 2s. CI
// runs this same script (see .github/workflows/ci.yml) on a shared,
// often-slower runner, so it only fails at 5x the target — enough to
// catch a real collapse, not noise from the runner having a slow minute.
const READ_TARGET_MS = 1000
const WRITE_TARGET_MS = 2000
const CI_MULTIPLIER = 5

let sawCollapse = false

async function timed<T>(label: string, targetMs: number, run: () => Promise<T>): Promise<void> {
  const start = performance.now()
  const { total, repeats } = await trackQueries(pool, run)
  const ms = performance.now() - start
  const flag = ms > targetMs ? ' SLOW' : ''
  console.log(`${label.padEnd(40)} ${ms.toFixed(0).padStart(6)} ms  ${String(total).padStart(5)} queries  ${repeats.length} repeated${flag}`)
  if (ms > targetMs * CI_MULTIPLIER) {
    console.error(`${label}: ${ms.toFixed(0)}ms is over ${CI_MULTIPLIER}x its ${targetMs}ms target`)
    sawCollapse = true
  }
}

async function main() {
  await migrate(db, { migrationsFolder: './drizzle' })

  console.log('Building fixtures (scale 1 and scale 10)...')
  const small = await buildPerfFixture(db, 1)
  const large = await buildPerfFixture(db, 10)
  const writes = await buildPerfFixture(db, 10)
  console.log('')

  const ctxLarge: ToolContext = { db, pool, tenantId: large.tenantId, catalog: new Catalog(db, large.tenantId), actorId: 'perf' }
  const ctxWrites: ToolContext = { db, pool, tenantId: writes.tenantId, catalog: new Catalog(db, writes.tenantId), actorId: 'perf' }

  await timed('getNeededAttention (small)', READ_TARGET_MS, () => getNeededAttention(db, small.tenantId))
  await timed('getNeededAttention (large)', READ_TARGET_MS, () => getNeededAttention(db, large.tenantId))
  await timed('reviewFirstPrices (small)', READ_TARGET_MS, () => reviewFirstPrices(db, small.tenantId))
  await timed('reviewFirstPrices (large)', READ_TARGET_MS, () => reviewFirstPrices(db, large.tenantId))
  await timed('calculateDishCost x5, shared cache', READ_TARGET_MS, async () => {
    const cache = new CostCache(db, large.tenantId)
    for (const id of large.dishIds.slice(0, 5)) await calculateDishCost(db, large.tenantId, id, {}, cache)
  })
  await timed('listDishOptions', READ_TARGET_MS, () => {
    const cache = new CostCache(db, large.tenantId)
    return listDishOptions(db, large.tenantId, large.dishIds.find((_, i) => i % 3 === 0)!, {}, cache)
  })
  await timed('search_dish', READ_TARGET_MS, () => executeTool(ctxLarge, 'search_dish', { __limit__: 100 }))
  await timed('search_ingredient', READ_TARGET_MS, () => executeTool(ctxLarge, 'search_ingredient', { __limit__: 100 }))
  await timed('getImportFiles', READ_TARGET_MS, () => getImportFiles(db, large.tenantId))
  await timed('salesSummary', READ_TARGET_MS, () =>
    salesSummary(db, large.tenantId, { range: { kind: 'custom', start: '2026-11-25', end: '2026-12-31' }, now: new Date('2026-12-31T12:00:00Z') }),
  )
  await timed('create_records x300', WRITE_TARGET_MS, () =>
    executeTool(ctxWrites, 'create_records', {
      groups: [{ entity_type_key: 'ingredient', rows: Array.from({ length: 300 }, (_, i) => ({ name_zh: `perf${i}`, base_unit: 'g' })) }],
    }),
  )
  await timed('batch_update x300', WRITE_TARGET_MS, () =>
    executeTool(ctxWrites, 'batch_update', {
      entity_type_key: 'ingredient',
      rows: writes.ingredientIds.slice(0, 300).map((id) => ({ id, name_en: 'perf' })),
    }),
  )

  await pool.end()
  if (sawCollapse) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
