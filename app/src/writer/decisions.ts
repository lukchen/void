import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { ChannelFeeError, feeOn, resolveChannelFee } from '../blocks/channel-fee.js'
import { PricingError, resolveDishPrice } from '../blocks/pricing.js'
import { DERIVED_FIELDS } from './derived-fields.js'
import { needsItsOwnConfirmation, quotePriceReplaced } from '../blocks/price-in-force.js'
import { pendingFirstPrices, priceInForceAt } from '../blocks/price-review.js'
import type { Catalog } from '../catalog/service.js'
import { changeRecords, channelFees, channels, dishes, dishPrices, provenance, rawFiles } from '../db/schema.js'
import { type ChangeRecord, describeChanges } from '../entities/describe.js'
import { isUuid, labelOf, loadEntityNames } from '../entities/names.js'

type Database = NodePgDatabase<Record<string, unknown>>

export interface DecisionItem {
  change: ChangeRecord
  // The price or rate this one would take the place of.
  now: string | null
  // The numbers of it the owner can correct before confirming.
  editable: string[]
  // For a channel's rate: what it keeps of one sale of a dish.
  example: { dish: string; price: string; fee: string } | null
}

export interface Decision {
  // 'first_prices', '<entity type>:<operation>', or a change's own id.
  key: string
  kind: 'first_prices' | 'group' | 'single'
  entityTypeKey: string
  operation: string
  count: number
  // In a group: someone was not sure of these.
  estimated: boolean
  changeIds: string[]
  // What the first prices are for; their table is reviewFirstPrices.
  channelIds: string[]
  optionPrices: number
  // The files these were read from.
  sources: string[]
  // Empty for first prices.
  items: DecisionItem[]
}

export interface RecentDecision {
  key: string
  status: 'approved' | 'rejected'
  decidedAt: string
  count: number
  entityTypeKeys: string[]
  changeIds: string[]
  // Of the only change in it.
  rowId: string | null
}

export interface NeedsYourOk {
  decisions: Decision[]
  // Changes that refer to one of the above, so they come after it.
  waiting: number
  recent: RecentDecision[]
  labels: Record<string, string>
  // Channels that are sold on, with no rate in force or waiting.
  channelsWithoutFee: string[]
}

const RECENT_LIMIT = 8

// Item 3.42: what waits for the owner, as the decisions there are to make
// rather than the rows they change. Every pending change is in exactly one
// decision, or waits for one.
export async function getNeedsYourOk(db: Database, tenantId: string, catalog: Catalog): Promise<NeedsYourOk> {
  const pending = await db
    .select()
    .from(changeRecords)
    .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending')))
    .orderBy(asc(changeRecords.proposedAt), asc(changeRecords.id))
  const kindOf = (record: ChangeRecord) => `${record.entityTypeKey}:${record.operation}`

  // A row that does not exist yet comes first; the same kind of row can be
  // confirmed in the same step, in whichever order that takes.
  const notThereYet = new Map(pending.filter((record) => record.operation === 'create').map((record) => [record.rowId, kindOf(record)]))
  const waitsForAnother = (record: ChangeRecord) =>
    Object.values(record.patch as Record<string, unknown>).some((value) => isUuid(value) && notThereYet.has(value) && notThereYet.get(value) !== kindOf(record))
  const ready = pending.filter((record) => !waitsForAnother(record))

  const firstPrices = new Set((await pendingFirstPrices(db, tenantId, ready)).map((price) => price.record.id))
  const groups = new Map<string, ChangeRecord[]>()
  const singles: ChangeRecord[] = []
  for (const record of ready) {
    if (firstPrices.has(record.id)) groups.set('first_prices', [...(groups.get('first_prices') ?? []), record])
    else if (await needsItsOwnConfirmation(db, tenantId, record)) singles.push(record)
    else groups.set(kindOf(record), [...(groups.get(kindOf(record)) ?? []), record])
  }

  const labels = await describeChanges(db, tenantId, catalog, pending)
  const sources = await sourceNames(db, tenantId, ready)
  const nameOf = (record: ChangeRecord) => labels.get(record.rowId) ?? ''
  const decision = async (key: string, kind: Decision['kind'], records: ChangeRecord[]): Promise<Decision> => {
    const first = records[0]!
    const patches = records.map((record) => record.patch as Record<string, unknown>)
    // By name, so correcting one does not move it.
    const listed = kind === 'first_prices' ? [] : [...records].sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || a.rowId.localeCompare(b.rowId))
    const numbers = new Set((await catalog.getEntityType(first.entityTypeKey))?.fields.filter((field) => field.type === 'number').map((field) => field.key))
    const items: DecisionItem[] = []
    for (const record of listed) {
      items.push({
        change: withoutFile(record),
        now: await valueNow(db, tenantId, record),
        editable: editableNumbers(record, numbers),
        example: record.entityTypeKey === 'channel_fee' ? await feeExample(db, tenantId, record, pending) : null,
      })
    }
    return {
      key,
      kind,
      entityTypeKey: first.entityTypeKey,
      operation: first.operation,
      count: records.length,
      estimated: records.some((record) => record.riskReasons?.includes('caller_flagged_low_confidence')),
      changeIds: records.map((record) => record.id),
      channelIds: kind === 'first_prices' ? [...new Set(patches.map((patch) => patch.channel_id).filter(isUuid))] : [],
      optionPrices: records.filter((record) => record.entityTypeKey === 'option_price').length,
      sources: [...new Set(patches.flatMap((patch) => sources.get(patch.provenance_id as string) ?? []))],
      items,
    }
  }
  const decisions: Decision[] = []
  // The most there is to get through in one step, first; then what is one each.
  for (const [key, records] of [...groups].sort((a, b) => b[1].length - a[1].length)) decisions.push(await decision(key, key === 'first_prices' ? 'first_prices' : 'group', records))
  for (const record of singles) decisions.push(await decision(record.id, 'single', [record]))

  const { recent, records: recentRecords } = await recentDecisions(db, tenantId)
  for (const [id, label] of await describeChanges(db, tenantId, catalog, recentRecords)) labels.set(id, label)
  const channelsWithoutFee = groups.has('channel_fee:create') ? await soldWithoutFee(db, tenantId, pending) : []
  for (const [id, { label }] of await loadEntityNames(db, tenantId, 'channel', channelsWithoutFee)) labels.set(id, label)

  return { decisions, waiting: pending.length - ready.length, recent, labels: Object.fromEntries(labels), channelsWithoutFee }
}

// A number that is calculated from others of the row is corrected through
// those, when the change gives them.
function editableNumbers(record: ChangeRecord, numbers: Set<string>): string[] {
  const patch = record.patch as Record<string, unknown>
  const derived = DERIVED_FIELDS[record.entityTypeKey]
  const given = Object.keys(patch).filter((key) => numbers.has(key) && typeof patch[key] === 'string')
  const fromOthers = derived?.reads.filter((key) => !derived.outputs.includes(key)).every((key) => given.includes(key)) ? derived.outputs : []
  return given.filter((key) => !fromOthers.includes(key))
}

// The first dish that was entered and has a price: what this rate takes
// from one sale of it on that channel, at the price there (in force, else
// waiting, else the dish's own).
async function feeExample(db: Database, tenantId: string, record: ChangeRecord, pending: ChangeRecord[]): Promise<DecisionItem['example']> {
  const patch = record.patch as Record<string, unknown>
  if (typeof patch.commission_percent !== 'string' || !isUuid(patch.channel_id)) return null
  const [dish] = await db
    .select({ id: dishes.id, nameZh: dishes.nameZh, nameEn: dishes.nameEn, price: dishes.price })
    .from(dishes)
    .where(and(eq(dishes.tenantId, tenantId), eq(dishes.paused, false), sql`${dishes.price} is not null`))
    .orderBy(asc(dishes.createdAt), asc(dishes.nameZh), asc(dishes.id))
    .limit(1)
  if (!dish) return null
  let price = dish.price!
  const waiting = pending.map((other) => (other.entityTypeKey === 'dish_price' ? (other.patch as Record<string, unknown>) : null)).find((p) => p?.dish_id === dish.id && p.channel_id === patch.channel_id)
  try {
    const inForce = await resolveDishPrice(db, tenantId, dish.id, patch.channel_id, patch.store_id as string | undefined)
    if (inForce.source !== 'dish_base') price = inForce.price
    else if (typeof waiting?.price === 'string') price = waiting.price
  } catch (error) {
    if (!(error instanceof PricingError)) throw error
  }
  const flatFee = typeof patch.flat_fee === 'string' ? patch.flat_fee : null
  return { dish: labelOf({ name_zh: dish.nameZh ?? '', name_en: dish.nameEn ?? '' }), price, fee: feeOn(price, { commissionPercent: patch.commission_percent, flatFee }) }
}

const withoutFile = (record: ChangeRecord): ChangeRecord =>
  record.entityTypeKey === 'raw_file' ? { ...record, patch: { ...(record.patch as Record<string, unknown>), content: null } } : record

async function valueNow(db: Database, tenantId: string, record: ChangeRecord): Promise<string | null> {
  if (record.entityTypeKey === 'channel_fee') {
    const patch = record.patch as Record<string, unknown>
    try {
      return (await resolveChannelFee(db, tenantId, patch.channel_id as string, patch.store_id as string | undefined)).commissionPercent
    } catch (error) {
      if (error instanceof ChannelFeeError) return null
      throw error
    }
  }
  return (await quotePriceReplaced(db, tenantId, record))?.price ?? (await priceInForceAt(db, tenantId, record))
}

async function sourceNames(db: Database, tenantId: string, records: ChangeRecord[]): Promise<Map<string, string>> {
  const ids = [...new Set(records.map((record) => (record.patch as Record<string, unknown>).provenance_id).filter(isUuid))]
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({ id: provenance.id, name: rawFiles.originalName })
    .from(provenance)
    .innerJoin(rawFiles, eq(rawFiles.id, provenance.rawFileId))
    .where(and(eq(provenance.tenantId, tenantId), inArray(provenance.id, ids)))
  return new Map(rows.map((row) => [row.id, row.name]))
}

async function soldWithoutFee(db: Database, tenantId: string, pending: ChangeRecord[]): Promise<string[]> {
  const proposed = (entityTypeKey: string) =>
    pending.filter((record) => record.entityTypeKey === entityTypeKey).map((record) => (record.patch as Record<string, unknown>).channel_id).filter(isUuid)
  const [priced, charged] = await Promise.all([
    db.selectDistinct({ id: dishPrices.channelId }).from(dishPrices).where(eq(dishPrices.tenantId, tenantId)),
    db.selectDistinct({ id: channelFees.channelId }).from(channelFees).where(eq(channelFees.tenantId, tenantId)),
  ])
  const hasFee = new Set<string>([...charged.map((row) => row.id), ...proposed('channel_fee')])
  const sold = [...new Set<string>([...priced.map((row) => row.id), ...proposed('dish_price')])].filter((id) => !hasFee.has(id))
  if (sold.length === 0) return []
  const known = await db.select({ id: channels.id }).from(channels).where(and(eq(channels.tenantId, tenantId), inArray(channels.id, sold)))
  return known.map((row) => row.id)
}

// What people (not the automatic approval) decided last, one line per step
// they took. A correction is not a refusal: another change took its place.
async function recentDecisions(db: Database, tenantId: string): Promise<{ recent: RecentDecision[]; records: ChangeRecord[] }> {
  const groups = await db
    .select({
      status: changeRecords.status,
      decidedAt: changeRecords.decidedAt,
      ids: sql<string[]>`array_agg(${changeRecords.id})`,
      rowIds: sql<string[]>`array_agg(${changeRecords.rowId})`,
      entityTypeKeys: sql<string[]>`array_agg(distinct ${changeRecords.entityTypeKey})`,
    })
    .from(changeRecords)
    .where(
      and(
        eq(changeRecords.tenantId, tenantId),
        inArray(changeRecords.status, ['approved', 'rejected']),
        sql`${changeRecords.operation} <> 'undo'`,
        sql`${changeRecords.decidedBy} not like 'system:%'`,
        sql`not (${changeRecords.status} = 'rejected' and exists (
          select 1 from change_records later
          where later.tenant_id = ${tenantId} and later.entity_type_key = ${changeRecords.entityTypeKey} and later.row_id = ${changeRecords.rowId}
            and later.id <> ${changeRecords.id} and later.proposed_at >= ${changeRecords.decidedAt}))`,
      ),
    )
    .groupBy(changeRecords.decidedAt, changeRecords.decidedBy, changeRecords.status)
    .orderBy(desc(changeRecords.decidedAt))
    .limit(RECENT_LIMIT)
  const recent = groups.map((group) => ({
    key: `${group.status}:${group.ids[0]}`,
    status: group.status as RecentDecision['status'],
    decidedAt: group.decidedAt!.toISOString(),
    count: group.ids.length,
    entityTypeKeys: group.entityTypeKeys,
    changeIds: group.ids,
    rowId: group.ids.length === 1 ? group.rowIds[0]! : null,
  }))
  const alone = recent.filter((group) => group.rowId !== null).map((group) => group.changeIds[0]!)
  const records = alone.length > 0 ? await db.select().from(changeRecords).where(and(eq(changeRecords.tenantId, tenantId), inArray(changeRecords.id, alone))) : []
  return { recent, records }
}
