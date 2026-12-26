import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { salesSummary } from '../src/blocks/sales.js'
import { addDays, dateOnlyToStartOfDayInZone, resolveRangeBounds, startOfDayInZone } from '../src/blocks/timezone.js'
import { db, pool } from '../src/db/client.js'
import { businesses, stores } from '../src/db/business-schema.js'
import { channels, orderLines, orders } from '../src/db/core-schema.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  await db.insert(businesses).values({ id: tenantId, name: 'Test Co', timezone: 'America/New_York' })
  return tenantId
}

async function makeStore(tenantId: string, name: string, timezone: string) {
  const [store] = await db.insert(stores).values({ tenantId, name, timezone }).returning()
  if (!store) throw new Error('store insert failed')
  return store
}

async function makeChannel(tenantId: string, key: string) {
  const [channel] = await db.insert(channels).values({ tenantId, key, nameEn: key }).returning()
  if (!channel) throw new Error('channel insert failed')
  return channel
}

async function makeOrder(
  tenantId: string,
  storeId: string,
  channelId: string,
  orderedAt: Date,
  lines: Array<{ quantity: string; unitPrice: string; lineTotal: string }>,
) {
  const [order] = await db.insert(orders).values({ tenantId, storeId, channelId, orderedAt }).returning()
  if (!order) throw new Error('order insert failed')
  await db.insert(orderLines).values(
    lines.map((line) => ({
      tenantId,
      orderId: order.id,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
    })),
  )
  return order
}

describe('blocks/timezone — zoned day bucketing', () => {
  test('startOfDayInZone finds the correct local calendar day either side of a UTC day boundary', () => {
    // America/New_York is UTC-5 in January (no DST). 04:59 UTC on the 15th
    // is 23:59 local on the 14th; 05:00 UTC on the 15th is 00:00 local on
    // the 15th — the boundary this test exists to pin down.
    const stillThe14th = startOfDayInZone(new Date('2026-01-15T04:59:00Z'), 'America/New_York')
    expect(stillThe14th.toISOString()).toBe('2026-01-14T05:00:00.000Z')

    const now15th = startOfDayInZone(new Date('2026-01-15T05:00:00Z'), 'America/New_York')
    expect(now15th.toISOString()).toBe('2026-01-15T05:00:00.000Z')
  })

  test('dateOnlyToStartOfDayInZone and resolveRangeBounds for a custom range', () => {
    const from = dateOnlyToStartOfDayInZone('2026-02-01', 'America/New_York')
    expect(from.toISOString()).toBe('2026-02-01T05:00:00.000Z')

    const bounds = resolveRangeBounds({ kind: 'custom', start: '2026-02-01', end: '2026-02-03' }, 'America/New_York', new Date())
    expect(bounds.from.toISOString()).toBe('2026-02-01T05:00:00.000Z')
    expect(bounds.to.toISOString()).toBe('2026-02-04T05:00:00.000Z')
  })

  test('resolveRangeBounds for 7d and 30d ends exactly at the start of tomorrow', () => {
    const now = new Date('2026-03-10T12:00:00Z')
    const todayStart = startOfDayInZone(now, 'America/New_York')
    const sevenDay = resolveRangeBounds({ kind: '7d' }, 'America/New_York', now)
    expect(sevenDay.to.getTime()).toBe(addDays(todayStart, 1).getTime())
    expect(sevenDay.from.getTime()).toBe(addDays(todayStart, -6).getTime())

    const thirtyDay = resolveRangeBounds({ kind: '30d' }, 'America/New_York', now)
    expect(thirtyDay.from.getTime()).toBe(addDays(todayStart, -29).getTime())
  })
})

describe('blocks/sales — salesSummary', () => {
  test('an order placed just after local midnight counts as today, not yesterday', async () => {
    const tenantId = await setUpTenant()
    const store = await makeStore(tenantId, 'NYC', 'America/New_York')
    const channel = await makeChannel(tenantId, 'pickup')

    // Local midnight on 2026-01-15 in America/New_York is 05:00 UTC.
    // "Just after midnight" = 05:02 UTC — two minutes into the new local day.
    const justAfterMidnight = new Date('2026-01-15T05:02:00Z')
    await makeOrder(tenantId, store.id, channel.id, justAfterMidnight, [
      { quantity: '2', unitPrice: '10.00', lineTotal: '20.00' },
    ])

    // One minute earlier (04:59 UTC) is still 2026-01-14 locally — must
    // NOT be counted in "today" relative to `now`.
    await makeOrder(tenantId, store.id, channel.id, new Date('2026-01-15T04:59:00Z'), [
      { quantity: '99', unitPrice: '1.00', lineTotal: '99.00' },
    ])

    const now = new Date('2026-01-15T06:00:00Z')
    const result = await salesSummary(db, tenantId, { storeId: store.id, range: { kind: 'today' }, now })

    expect(result.total).toEqual({ orders: 1, itemsSold: '2', grossSales: '20' })
  })

  test('"all stores" equals the sum of the stores, each bucketed in its own timezone', async () => {
    const tenantId = await setUpTenant()
    const nyc = await makeStore(tenantId, 'NYC', 'America/New_York')
    const shanghai = await makeStore(tenantId, 'Shanghai', 'Asia/Shanghai')
    const pickup = await makeChannel(tenantId, 'pickup')
    const delivery = await makeChannel(tenantId, 'delivery')

    const now = new Date('2026-01-15T12:00:00Z')
    const nycToday = startOfDayInZone(now, 'America/New_York')
    const shanghaiToday = startOfDayInZone(now, 'Asia/Shanghai')

    await makeOrder(tenantId, nyc.id, pickup.id, new Date(nycToday.getTime() + 60 * 60 * 1000), [
      { quantity: '3', unitPrice: '5.00', lineTotal: '15.00' },
    ])
    await makeOrder(tenantId, shanghai.id, delivery.id, new Date(shanghaiToday.getTime() + 60 * 60 * 1000), [
      { quantity: '4', unitPrice: '8.00', lineTotal: '32.00' },
      { quantity: '1', unitPrice: '6.00', lineTotal: '6.00' },
    ])

    const nycOnly = await salesSummary(db, tenantId, { storeId: nyc.id, range: { kind: 'today' }, now })
    const shanghaiOnly = await salesSummary(db, tenantId, { storeId: shanghai.id, range: { kind: 'today' }, now })
    const all = await salesSummary(db, tenantId, { range: { kind: 'today' }, now })

    expect(all.total.orders).toBe(nycOnly.total.orders + shanghaiOnly.total.orders)
    expect(all.total.itemsSold).toBe('8')
    expect(all.total.grossSales).toBe('53')
    expect(all.byStore).toHaveLength(2)

    const byChannelKeys = all.byChannel.map((c) => c.channelKey).sort()
    expect(byChannelKeys).toEqual(['delivery', 'pickup'])
    const deliveryTotal = all.byChannel.find((c) => c.channelKey === 'delivery')
    expect(deliveryTotal).toMatchObject({ orders: 1, itemsSold: '5', grossSales: '38' })
  })

  test('an order with no store_id is excluded from every store/channel breakdown', async () => {
    const tenantId = await setUpTenant()
    const store = await makeStore(tenantId, 'NYC', 'America/New_York')
    const channel = await makeChannel(tenantId, 'pickup')
    const now = new Date('2026-01-15T12:00:00Z')

    const [storelessOrder] = await db
      .insert(orders)
      .values({ tenantId, channelId: channel.id, orderedAt: now })
      .returning()
    if (!storelessOrder) throw new Error('order insert failed')
    await db.insert(orderLines).values({ tenantId, orderId: storelessOrder.id, quantity: '1', unitPrice: '1.00', lineTotal: '1.00' })

    const result = await salesSummary(db, tenantId, { storeId: store.id, range: { kind: 'today' }, now })
    expect(result.total).toEqual({ orders: 0, itemsSold: '0', grossSales: '0' })
  })
})
