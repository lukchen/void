import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, test } from 'vitest'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { users } from '../src/db/schema.js'
import { describeChanges } from '../src/entities/describe.js'
import { executeListChanges, listChangeRecords } from '../src/tools/changes.js'
import { Writer } from '../src/writer/service.js'
import { writeRegistry } from '../src/writer/registry.js'
import { changeActor, changeReason, changeValue } from '../web/src/changes.js'
import { translate, type TranslationKey } from '../web/src/i18n/translations.js'

afterAll(async () => {
  await pool.end()
})

async function setUp() {
  const { businessId: tenantId, storeId } = await createBusinessWithFirstStore(db, { businessName: 'Names', timezone: 'America/New_York', storeName: 'Main' })
  const catalog = new Catalog(db, tenantId)
  const writer = new Writer(db, tenantId, catalog)
  const propose = async (entityTypeKey: string, patch: Record<string, unknown>, options: { pending?: boolean; rowId?: string; proposedBy?: string } = {}) =>
    writer.propose({
      entityTypeKey,
      patch,
      proposedBy: options.proposedBy ?? 'local-ai',
      lowConfidence: options.pending,
      ...(options.rowId ? { operation: 'update' as const, rowId: options.rowId } : { operation: 'create' as const }),
    })
  const labelsOf = async () => {
    const { records, labels } = await listChangeRecords({ db, tenantId, catalog }, { limit: 200 })
    return { records, labels }
  }
  return { tenantId, storeId, catalog, writer, propose, labelsOf }
}

describe('item 3.39 — changes are described by name', () => {
  test('a quote says which ingredient and supplier, on creation and when its price changes', async () => {
    const { propose, labelsOf } = await setUp()
    const tallow = await propose('ingredient', { name_zh: '牛油', name_en: 'beef tallow', base_unit: 'g' })
    const supplier = await propose('supplier', { name: 'Ding Ho Foods' })
    const quote = await propose('quote', { ingredient_id: tallow.rowId, supplier_id: supplier.rowId, price_per_unit: '3.00', unit: 'lb', quoted_at: new Date('2026-12-01T12:00:00Z') })
    const change = await propose('quote', { price_per_unit: '3.50' }, { rowId: quote.rowId, pending: true })
    const { labels } = await labelsOf()
    expect(labels.get(tallow.rowId)).toBe('牛油 / beef tallow')
    expect(labels.get(change.rowId)).toBe('牛油 / beef tallow · Ding Ho Foods')
  })

  test('a row that refers to rows still waiting is named too', async () => {
    const { propose, labelsOf } = await setUp()
    const channel = await propose('channel', { key: 'fantuan', name_zh: '饭团' }, { pending: true })
    const fee = await propose('channel_fee', { channel_id: channel.rowId, commission_percent: '30' }, { pending: true })
    expect(fee.status).toBe('pending')
    const { labels } = await labelsOf()
    expect(labels.get(channel.rowId)).toBe('饭团')
    expect(labels.get(fee.rowId)).toBe('饭团')
  })

  test('the old value of a reference is named as well as the new one', async () => {
    const { tenantId, catalog, propose } = await setUp()
    const a = await propose('recipe', { name_zh: '旧配方', yield_qty: '1', yield_unit: 'serving' })
    const b = await propose('recipe', { name_zh: '新配方', yield_qty: '1', yield_unit: 'serving' })
    const dish = await propose('dish', { name_zh: '面', recipe_id: a.rowId })
    const change = await propose('dish', { recipe_id: b.rowId }, { rowId: dish.rowId, pending: true })
    const previous = { ...change, previousValues: { recipe_id: a.rowId } }
    const labels = await describeChanges(db, tenantId, catalog, [previous])
    expect([labels.get(a.rowId), labels.get(b.rowId)]).toEqual(['旧配方', '新配方'])
  })

  test('people are named, and another business stays out of it', async () => {
    const { propose, labelsOf } = await setUp()
    const other = await setUp()
    const secret = await other.propose('recipe', { name_zh: '别家的配方', yield_qty: '1', yield_unit: 'serving' })
    const [person] = await db.insert(users).values({ email: `${randomUUID()}@test.local`, passwordHash: 'x', name: 'Test Person' }).returning()
    await propose('dish', { name_zh: '面', recipe_id: secret.rowId }, { pending: true, proposedBy: `user:${person!.id}` })
    const { labels } = await labelsOf()
    expect(labels.get(`user:${person!.id}`)).toBe('Test Person')
    expect(labels.has(secret.rowId)).toBe(false)
  })

  test('list_changes names the row and its references for the AI', async () => {
    const { tenantId, catalog, propose } = await setUp()
    const channel = await propose('channel', { key: 'fantuan', name_zh: '饭团' })
    await propose('channel_fee', { channel_id: channel.rowId, commission_percent: '30' })
    const [fee] = await executeListChanges({ db, pool, tenantId, catalog }, { entity_type_key: 'channel_fee' })
    expect(fee!.names).toEqual({ row: '饭团', channel_id: '饭团' })
  })

  test('every entity type that can be changed has a name and named fields in both languages', async () => {
    const { catalog } = await setUp()
    for (const key of Object.keys(writeRegistry)) {
      const entityType = await catalog.getEntityType(key)
      expect(entityType, key).not.toBeNull()
      for (const { name, key: what } of [{ name: entityType!.name, key }, ...entityType!.fields]) {
        expect((name as { zh?: string }).zh, `${key}.${what} zh`).toBeTruthy()
        expect((name as { en?: string }).en, `${key}.${what} en`).toBeTruthy()
      }
    }
  })
})

describe('item 3.39 — how the Pending page words a change', () => {
  const id = randomUUID()
  const t = (key: TranslationKey) => translate('zh', key)
  const words = { labels: { [id]: '牛油' }, t, typeName: (key: string) => (key === 'dish' ? '菜品' : key) }
  const field = (type: string, key = 'x') => ({ key, type })

  test('never an id, known or not', () => {
    expect(changeValue(id, field('ref'), words)).toBe('牛油')
    expect(changeValue(randomUUID(), field('ref'), words)).toBe('找不到的记录')
    expect(changeValue({ params: { ingredientId: id } }, field('json'), words)).toBe('{"params":{"ingredientId":"牛油"}}')
    expect(changeActor(`user:${randomUUID()}`, words)).toBe('成员（未命名）')
    expect(changeActor(`token:${randomUUID()}`, words)).toBe('AI 连接（未命名）')
  })

  test('plain values keep exactly what was written', () => {
    expect(changeValue('3.460000', field('number'), words)).toBe('3.460000')
    expect(changeValue('0', field('number'), words)).toBe('0')
    expect(changeValue(['egg', 'soy'], field('array'), words)).toBe('egg, soy')
    expect(changeValue([], field('array'), words)).toBe('没填')
    expect(changeValue(true, field('boolean'), words)).toBe('是')
    expect(changeValue('dish', field('string', 'entity_type_key'), words)).toBe('菜品')
  })

  test('reasons and actors are words; the note stays as written', () => {
    expect(changeReason('caller_flagged_low_confidence', t)).toBe('录入的人不确定')
    expect(changeReason('caller_note: 请核实', t)).toBe('备注: 请核实')
    expect(changeActor('system:auto-approve', words)).toBe('自动批准')
  })
})
