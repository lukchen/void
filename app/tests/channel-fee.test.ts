import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'
import { ChannelFeeError, resolveChannelFee } from '../src/blocks/channel-fee.js'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords } from '../src/db/schema.js'
import { executeTool } from '../src/tools/execute.js'
import { Writer } from '../src/writer/service.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const { businessId: tenantId, storeId } = await createBusinessWithFirstStore(db, { businessName: 'Fees', storeName: 'Main', timezone: 'America/New_York' })
  const catalog = new Catalog(db, tenantId)
  const writer = new Writer(db, tenantId, catalog)
  const call = (name: string, input: Record<string, unknown>) => executeTool({ db, pool, tenantId, catalog, actorId: 'local-ai' }, name, input) as Promise<any>
  const { rowId: channelId } = await call('create_channel', { key: 'uber_eats', name_en: 'Uber Eats' })
  const propose = (fields: Record<string, unknown>) => call('create_channel_fee', { channel_id: 'Uber Eats', ...fields })
  const approved = async (fields: Record<string, unknown>) => {
    const change = await propose(fields)
    await writer.approve(change.id, 'owner')
    return change
  }
  const at = (date: string, store?: string) => resolveChannelFee(db, tenantId, channelId, store, new Date(date))
  return { tenantId, storeId, channelId, call, writer, propose, approved, at }
}

test('a rate change next month does not alter what is recorded for this month', async () => {
  const { call, propose, writer, approved, at } = await setUp()
  const first = await approved({ commission_percent: '23', flat_fee: '0.30', effective_at: '2026-12-01' })
  const december = await at('2026-12-27')
  expect(december).toMatchObject({ commissionPercent: '23', flatFee: '0.30' })

  const change = await propose({ commission_percent: '25', effective_at: '2027-01-01' })
  expect(change.status).toBe('pending')
  expect((await at('2027-01-15')).commissionPercent).toBe('23') // not before the owner confirms
  await writer.approve(change.id, 'owner')
  expect(await at('2026-12-27')).toEqual(december)
  expect(await at('2027-01-15')).toMatchObject({ commissionPercent: '25', flatFee: '0' })

  // The change is at midnight in Boston, not in UTC: New Year's Eve
  // dinner is still charged the old rate.
  expect((await at('2027-01-01T04:59:00Z')).commissionPercent).toBe('23')
  expect((await at('2027-01-01T05:00:00Z')).commissionPercent).toBe('25')

  // Nor can the recorded row be edited.
  await expect(call('update_channel_fee', { id: first.rowId, commission_percent: '30' })).rejects.toThrow('create a new row')
})

test("a store's own fee comes before the channel's, and before any fee there is no answer", async () => {
  const { storeId, channelId, approved, at } = await setUp()
  await approved({ commission_percent: '2.6', effective_at: '2026-12-01' })
  await approved({ commission_percent: '2', store_id: 'Main', effective_at: '2026-11-01' })
  expect((await at('2026-12-27', storeId)).commissionPercent).toBe('2')
  expect((await at('2026-12-27')).commissionPercent).toBe('2.6')
  expect((await at('2026-12-27', randomUUID())).commissionPercent).toBe('2.6')
  await expect(at('2026-10-01')).rejects.toThrow(ChannelFeeError)
  await expect(resolveChannelFee(db, randomUUID(), channelId)).rejects.toThrow(ChannelFeeError)
})

test('impossible fees, and two for the same moment, are refused', async () => {
  const { approved } = await setUp()
  await approved({ commission_percent: '30', effective_at: '2026-12-01' })
  await expect(approved({ commission_percent: '20', effective_at: '2026-12-01' })).rejects.toMatchObject({ constraint: 'channel_fees_place_and_time' })
  await expect(approved({ commission_percent: '130', effective_at: '2026-12-02' })).rejects.toMatchObject({ constraint: 'channel_fees_percent_range' })
  await expect(approved({ commission_percent: '3', flat_fee: '-1', effective_at: '2026-12-02' })).rejects.toMatchObject({ constraint: 'channel_fees_flat_not_negative' })
})

test("a store's fee starts at that store's midnight, also when entered in a group; a stated time is kept", async () => {
  const { call, tenantId } = await setUp()
  await call('create_store', { name: 'LA', timezone: 'America/Los_Angeles' })
  const startOf = async (fields: Record<string, unknown>) => {
    const { rows } = await call('create_records', { groups: [{ entity_type_key: 'channel_fee', rows: [{ channel_id: 'Uber Eats', commission_percent: '1', ...fields }] }] })
    const [change] = await db.select().from(changeRecords).where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.rowId, rows[0].rowId)))
    return (change!.patch as Record<string, unknown>).effective_at
  }
  expect(await startOf({ store_id: 'LA', effective_at: '2027-01-01' })).toBe('2027-01-01T08:00:00.000Z')
  expect(await startOf({ effective_at: '2027-07-01' })).toBe('2027-07-01T04:00:00.000Z')
  expect(await startOf({ effective_at: '2027-01-01T10:00:00Z' })).toBe('2027-01-01T10:00:00.000Z')
})
