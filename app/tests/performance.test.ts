import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { CostCache } from '../src/blocks/cost-cache.js'
import { calculateDishCost } from '../src/blocks/dish-cost.js'
import { listDishOptions } from '../src/blocks/dish-options.js'
import { reviewFirstPrices } from '../src/blocks/price-review.js'
import { salesSummary } from '../src/blocks/sales.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords } from '../src/db/schema.js'
import { getImportFiles } from '../src/import/service.js'
import { buildPerfFixture, type PerfFixture } from '../src/lib/perf-fixture.js'
import { describeRepeats, trackQueries } from '../src/lib/query-tracking.js'
import { getNeededAttention } from '../src/overview/service.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'
import { Writer } from '../src/writer/service.js'
import { BUDGETS } from './performance/budgets.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
}, 60_000)

afterAll(async () => {
  await pool.end()
})

// Built once per run (one `small` and one `large` per vitest process, not
// once per test): three because the create/update/approve tests mutate
// what they touch, and must not change what the read-only budgets above
// see if they happen to run afterward.
let small: PerfFixture
let large: PerfFixture
let writes: PerfFixture

beforeAll(async () => {
  small = await buildPerfFixture(db, 1)
  large = await buildPerfFixture(db, 10)
  writes = await buildPerfFixture(db, 10)
}, 120_000)

function checkBudget(
  name: keyof typeof BUDGETS,
  scale: 'small' | 'large',
  outcome: { total: number; repeats: { text: string; params: unknown[]; count: number }[] },
  allowedRepeats: RegExp[] = [],
) {
  const budget = BUDGETS[name]!
  const unexplained = outcome.repeats.filter((repeat) => !allowedRepeats.some((pattern) => pattern.test(repeat.text)))
  expect(unexplained, `${name} (${scale}) read the same row twice:\n${describeRepeats(unexplained)}`).toEqual([])
  expect(outcome.total, `${name} (${scale}): ${outcome.total} queries, budget ${budget[scale]}`).toBeLessThanOrEqual(budget[scale])
}

function toolContextFor(tenantId: string): ToolContext {
  return { db, pool, tenantId, catalog: new Catalog(db, tenantId), actorId: 'perf-test' }
}

describe('item 3.52 — performance tests', () => {
  describe('Home (getNeededAttention)', () => {
    test('small business', async () => {
      const outcome = await trackQueries(pool, () => getNeededAttention(db, small.tenantId))
      checkBudget('getNeededAttention', 'small', outcome)
    })
    test('business ten times as large', async () => {
      const outcome = await trackQueries(pool, () => getNeededAttention(db, large.tenantId))
      checkBudget('getNeededAttention', 'large', outcome)
    })
  })

  describe('needs-your-OK price table (reviewFirstPrices)', () => {
    test('small business', async () => {
      const outcome = await trackQueries(pool, () => reviewFirstPrices(db, small.tenantId))
      checkBudget('reviewFirstPrices', 'small', outcome)
    })
    test('business ten times as large', async () => {
      const outcome = await trackQueries(pool, () => reviewFirstPrices(db, large.tenantId))
      checkBudget('reviewFirstPrices', 'large', outcome)
    })
  })

  describe('dish cost, several dishes costed in one request', () => {
    test('sharing one CostCache — small business', async () => {
      const cache = new CostCache(db, small.tenantId)
      const outcome = await trackQueries(pool, async () => {
        for (const id of small.dishIds.slice(0, 5)) await calculateDishCost(db, small.tenantId, id, {}, cache)
      })
      checkBudget('dishCostBatch', 'small', outcome)
    })
    test('sharing one CostCache — business ten times as large', async () => {
      const cache = new CostCache(db, large.tenantId)
      const outcome = await trackQueries(pool, async () => {
        for (const id of large.dishIds.slice(0, 5)) await calculateDishCost(db, large.tenantId, id, {}, cache)
      })
      checkBudget('dishCostBatch', 'large', outcome)
    })

    // Acceptance (backlog 3.52): a test that costs dishes one by one with
    // a query each fails too — demonstrated here by showing the detector
    // itself catches it: costing the same several dishes with no shared
    // cache (each call builds its own, per dish-cost.ts's default) repeats
    // the tenant-wide reads once per dish instead of once total.
    test('costing dishes one by one, with no shared cache, is caught as repeated reads', async () => {
      const outcome = await trackQueries(pool, async () => {
        for (const id of large.dishIds.slice(0, 5)) await calculateDishCost(db, large.tenantId, id)
      })
      expect(outcome.repeats.length, 'expected the one-by-one pattern (no shared cache) to repeat a query').toBeGreaterThan(0)
    })
  })

  describe('a dish\'s options (listDishOptions)', () => {
    test('small business', async () => {
      const dishId = small.dishIds.find((_, i) => i % 3 === 0)!
      const cache = new CostCache(db, small.tenantId)
      const outcome = await trackQueries(pool, () => listDishOptions(db, small.tenantId, dishId, {}, cache))
      checkBudget('listDishOptions', 'small', outcome)
    })
    test('business ten times as large', async () => {
      const dishId = large.dishIds.find((_, i) => i % 3 === 0)!
      const cache = new CostCache(db, large.tenantId)
      const outcome = await trackQueries(pool, () => listDishOptions(db, large.tenantId, dishId, {}, cache))
      checkBudget('listDishOptions', 'large', outcome)
    })
  })

  describe('search and entity lists', () => {
    test('search_dish', async () => {
      const ctx = toolContextFor(large.tenantId)
      const outcome = await trackQueries(pool, () => executeTool(ctx, 'search_dish', { __limit__: 100 }))
      checkBudget('searchDish', 'large', outcome)
    })
    test('search_ingredient', async () => {
      const ctx = toolContextFor(large.tenantId)
      const outcome = await trackQueries(pool, () => executeTool(ctx, 'search_ingredient', { __limit__: 100 }))
      checkBudget('searchIngredient', 'large', outcome)
    })
  })

  describe('Import', () => {
    test('getImportFiles', async () => {
      const outcome = await trackQueries(pool, () => getImportFiles(db, large.tenantId))
      checkBudget('getImportFiles', 'large', outcome)
    })
  })

  describe('sales summary', () => {
    test('salesSummary over the whole range', async () => {
      const outcome = await trackQueries(pool, () =>
        salesSummary(db, large.tenantId, { range: { kind: 'custom', start: '2026-11-25', end: '2026-12-31' }, now: new Date('2026-12-31T12:00:00Z') }),
      )
      checkBudget('salesSummary', 'large', outcome)
    })
  })

  describe('create_records and batch_update, 300 rows', () => {
    test(
      'create_records: 300 new ingredients in one call',
      async () => {
        const ctx = toolContextFor(writes.tenantId)
        const rows = Array.from({ length: 300 }, (_, i) => ({ name_zh: `批量原料${i + 1}`, base_unit: 'g' }))
        const outcome = await trackQueries(pool, () => executeTool(ctx, 'create_records', { groups: [{ entity_type_key: 'ingredient', rows }] }))
        checkBudget('createRecords300', 'large', outcome)
      },
      30_000,
    )

    test(
      'batch_update: 300 existing ingredients in one call',
      async () => {
        const ctx = toolContextFor(writes.tenantId)
        const rows = writes.ingredientIds.slice(0, 300).map((id) => ({ id, name_en: 'updated' }))
        const outcome = await trackQueries(pool, () => executeTool(ctx, 'batch_update', { entity_type_key: 'ingredient', rows }))
        checkBudget('batchUpdate300', 'large', outcome)
      },
      30_000,
    )
  })

  describe('approving 200 pending changes', () => {
    test('one at a time, as /change-records/bulk-approve does it', async () => {
      const writer = new Writer(db, writes.tenantId, new Catalog(db, writes.tenantId))
      const pendingIds = await db
        .select({ id: changeRecords.id })
        .from(changeRecords)
        .where(and(eq(changeRecords.tenantId, writes.tenantId), eq(changeRecords.status, 'pending')))
        .limit(200)
      const outcome = await trackQueries(pool, async () => {
        for (const { id } of pendingIds) await writer.approve(id, 'perf-test')
      })
      // Known, accepted gap (not fixed here): Catalog.getEntityType has no
      // cache, so each approval re-reads the same entity type's catalog
      // metadata. Caching it was tried and reverted — a Catalog instance
      // must see a write made through any other instance, or through a
      // raw catalog_fields update (tests/business.test.ts, item 3.26,
      // depends on exactly that) — so a safe fix needs a cache the Writer
      // explicitly opts into for one known-safe batch, not one baked into
      // Catalog itself. Left for a follow-up; the budget below already
      // covers the full, uncached cost.
      checkBudget('approve200', 'large', outcome, [/^select .* from "catalog_entity_types"/, /^select .* from "catalog_fields"/])
    })
  })
})
