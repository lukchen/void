import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { channelFees } from '../db/schema.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class ChannelFeeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChannelFeeError'
  }
}

export interface ChannelFee {
  channelFeeId: string
  // 30 means 30%.
  commissionPercent: string
  flatFee: string
  effectiveAt: Date
}

// The fee in force at `asOf` (item 3.38): the store's own if it has one,
// else the channel's — the same order as blocks/pricing.ts. An order is
// always looked up at the time it was placed, so a later rate never
// reaches it (rule 6). No fee on record is an error, not 0%.
export async function resolveChannelFee(
  db: Database,
  tenantId: string,
  channelId: string,
  storeId?: string | null,
  asOf: Date = new Date(),
): Promise<ChannelFee> {
  const everyStore = isNull(channelFees.storeId)
  const [row] = await db
    .select()
    .from(channelFees)
    .where(
      and(
        eq(channelFees.tenantId, tenantId),
        eq(channelFees.channelId, channelId),
        storeId ? or(eq(channelFees.storeId, storeId), everyStore) : everyStore,
        lte(channelFees.effectiveAt, asOf),
      ),
    )
    .orderBy(sql`${channelFees.storeId} is null`, desc(channelFees.effectiveAt))
    .limit(1)
  if (!row) throw new ChannelFeeError(`no fee recorded for channel ${channelId} at ${asOf.toISOString()}`)
  return { channelFeeId: row.id, commissionPercent: row.commissionPercent, flatFee: row.flatFee, effectiveAt: row.effectiveAt }
}
