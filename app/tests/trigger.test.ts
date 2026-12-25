import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerTriggerEntityType } from '../src/catalog/trigger-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { ingredients, quotes, suppliers } from '../src/db/schema.js'
import { triggerFirings, triggers } from '../src/db/triggers-schema.js'
import { startBoss, stopBoss, TRIGGER_QUEUE } from '../src/jobs/boss.js'
import { registerTriggerWorker, scheduleTrigger } from '../src/jobs/triggers.js'
import { checkConditionTrigger, fireScheduleTrigger, loadTrigger, TriggerError } from '../src/triggers/service.js'
import { Writer } from '../src/writer/service.js'
import { and, eq } from 'drizzle-orm'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerTriggerEntityType(catalog)
  const writer = new Writer(db, tenantId, catalog)
  return { tenantId, catalog, writer }
}

// 牛腩 (beef brisket), priced by one supplier — the acceptance case's own
// example ("牛腩's cost crossing a threshold"). A later `preferred: true`
// quote with a later `quotedAt` becomes the new current price, matching
// how 2.4's cost block resolves "current" (tests/cost.test.ts already
// covers that resolution rule; this just needs *a* current price that can
// change between checks).
async function seedBeefBrisket(tenantId: string) {
  const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'Ding Ho Foods' }).returning()
  const [ingredient] = await db.insert(ingredients).values({ tenantId, nameZh: '牛腩', nameEn: 'beef brisket', baseUnit: 'lb' }).returning()
  return { ingredientId: ingredient!.id, supplierId: supplier!.id }
}

async function quoteBeefBrisket(tenantId: string, ingredientId: string, supplierId: string, pricePerUnit: string, quotedAt: Date) {
  await db.insert(quotes).values({ tenantId, ingredientId, supplierId, pricePerUnit, unit: 'lb', preferred: true, quotedAt })
}

async function countFirings(tenantId: string, triggerId: string): Promise<number> {
  const rows = await db.select().from(triggerFirings).where(and(eq(triggerFirings.tenantId, tenantId), eq(triggerFirings.triggerId, triggerId)))
  return rows.length
}

describe('Trigger block v1 (item 2.8): condition edge-triggering', () => {
  test('fires once on crossing, not again while it stays crossed, and fires again on a later re-crossing', async () => {
    const { tenantId, writer } = await setUpTenant()
    const { ingredientId, supplierId } = await seedBeefBrisket(tenantId)
    let quotedAt = new Date('2026-12-01T00:00:00Z')
    await quoteBeefBrisket(tenantId, ingredientId, supplierId, '3.00', quotedAt)

    await writer.propose({
      entityTypeKey: 'trigger',
      operation: 'create',
      patch: {
        key: 'beef_brisket_cost_alert',
        kind: 'condition',
        schedule: '*/5 * * * *',
        condition: {
          block_key: 'preferred_quote_price',
          params: { ingredientId },
          result_field: 'pricePerUnit',
          operator: 'gt',
          threshold: '3.50',
        },
      },
      proposedBy: 'ai',
    })
    const trigger = await loadTrigger(db, tenantId, 'beef_brisket_cost_alert')

    // Below threshold: no fire.
    expect(await checkConditionTrigger(db, tenantId, 'beef_brisket_cost_alert')).toBe(false)
    expect(await countFirings(tenantId, trigger.id)).toBe(0)

    // Crosses above threshold: fires once.
    quotedAt = new Date('2026-12-02T00:00:00Z')
    await quoteBeefBrisket(tenantId, ingredientId, supplierId, '4.00', quotedAt)
    expect(await checkConditionTrigger(db, tenantId, 'beef_brisket_cost_alert')).toBe(true)
    expect(await countFirings(tenantId, trigger.id)).toBe(1)

    // Stays crossed (checked again, nothing changed): does not re-fire.
    expect(await checkConditionTrigger(db, tenantId, 'beef_brisket_cost_alert')).toBe(false)
    expect(await countFirings(tenantId, trigger.id)).toBe(1)

    // Drops back below threshold: no fire, but resets the edge.
    quotedAt = new Date('2026-12-03T00:00:00Z')
    await quoteBeefBrisket(tenantId, ingredientId, supplierId, '2.50', quotedAt)
    expect(await checkConditionTrigger(db, tenantId, 'beef_brisket_cost_alert')).toBe(false)
    expect(await countFirings(tenantId, trigger.id)).toBe(1)

    // Crosses above threshold again: fires a second time.
    quotedAt = new Date('2026-12-04T00:00:00Z')
    await quoteBeefBrisket(tenantId, ingredientId, supplierId, '4.20', quotedAt)
    expect(await checkConditionTrigger(db, tenantId, 'beef_brisket_cost_alert')).toBe(true)
    expect(await countFirings(tenantId, trigger.id)).toBe(2)
  })

  test('checking an unknown trigger key throws TriggerError', async () => {
    const { tenantId } = await setUpTenant()
    await expect(checkConditionTrigger(db, tenantId, 'no_such_trigger')).rejects.toThrow(TriggerError)
  })

  test('checkConditionTrigger refuses a schedule-kind trigger', async () => {
    const { tenantId, writer } = await setUpTenant()
    await writer.propose({
      entityTypeKey: 'trigger',
      operation: 'create',
      patch: { key: 'daily_report', kind: 'schedule', schedule: '0 9 * * *' },
      proposedBy: 'ai',
    })
    await expect(checkConditionTrigger(db, tenantId, 'daily_report')).rejects.toThrow(TriggerError)
  })

  test('fireScheduleTrigger refuses a condition-kind trigger', async () => {
    const { tenantId, writer } = await setUpTenant()
    const { ingredientId } = await seedBeefBrisket(tenantId)
    await writer.propose({
      entityTypeKey: 'trigger',
      operation: 'create',
      patch: {
        key: 'cost_alert',
        kind: 'condition',
        schedule: '*/5 * * * *',
        condition: { block_key: 'preferred_quote_price', params: { ingredientId }, result_field: 'pricePerUnit', operator: 'gt', threshold: '3.50' },
      },
      proposedBy: 'ai',
    })
    await expect(fireScheduleTrigger(db, tenantId, 'cost_alert')).rejects.toThrow(TriggerError)
  })
})

describe('Trigger block v1 (item 2.8): pg-boss integration', () => {
  let boss: Awaited<ReturnType<typeof startBoss>>

  beforeAll(async () => {
    boss = await startBoss()
    await registerTriggerWorker(boss)
  })

  afterAll(async () => {
    await stopBoss()
  })

  async function waitForFiring(tenantId: string, triggerId: string, timeoutMs = 10000): Promise<number> {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const count = await countFirings(tenantId, triggerId)
      if (count > 0) return count
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return countFirings(tenantId, triggerId)
  }

  test('scheduling a Trigger registers its cron expression with pg-boss, so it fires with no human kicking it off', async () => {
    const { tenantId, writer } = await setUpTenant()
    await writer.propose({
      entityTypeKey: 'trigger',
      operation: 'create',
      patch: { key: 'daily_report', kind: 'schedule', schedule: '0 9 * * *' },
      proposedBy: 'ai',
    })
    const trigger = await loadTrigger(db, tenantId, 'daily_report')

    await scheduleTrigger(boss, tenantId, trigger)

    const schedule = await boss.getSchedule(TRIGGER_QUEUE, trigger.id)
    expect(schedule).toMatchObject({ cron: '0 9 * * *', data: { tenantId, triggerKey: 'daily_report' } })
  })

  test('a schedule Trigger job, once enqueued, is picked up by the worker and recorded as a firing', async () => {
    const { tenantId, writer } = await setUpTenant()
    await writer.propose({
      entityTypeKey: 'trigger',
      operation: 'create',
      patch: { key: 'nightly_job', kind: 'schedule', schedule: '0 2 * * *' },
      proposedBy: 'ai',
    })
    const trigger = await loadTrigger(db, tenantId, 'nightly_job')

    // Simulates what a real cron tick enqueues, without waiting on one —
    // the worker registered above is the same one a live cron tick would
    // hand the job to.
    await boss.send(TRIGGER_QUEUE, { tenantId, triggerKey: 'nightly_job' })

    expect(await waitForFiring(tenantId, trigger.id)).toBe(1)
  }, 15000)

  test('a condition Trigger job that is already past its threshold is recorded as a firing through the worker', async () => {
    const { tenantId, writer } = await setUpTenant()
    const { ingredientId, supplierId } = await seedBeefBrisket(tenantId)
    await quoteBeefBrisket(tenantId, ingredientId, supplierId, '5.00', new Date('2026-12-01T00:00:00Z'))

    await writer.propose({
      entityTypeKey: 'trigger',
      operation: 'create',
      patch: {
        key: 'worker_cost_alert',
        kind: 'condition',
        schedule: '*/5 * * * *',
        condition: { block_key: 'preferred_quote_price', params: { ingredientId }, result_field: 'pricePerUnit', operator: 'gt', threshold: '3.50' },
      },
      proposedBy: 'ai',
    })
    const trigger = await loadTrigger(db, tenantId, 'worker_cost_alert')

    await boss.send(TRIGGER_QUEUE, { tenantId, triggerKey: 'worker_cost_alert' })

    expect(await waitForFiring(tenantId, trigger.id)).toBe(1)
  }, 15000)
})
