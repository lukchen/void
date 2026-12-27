import { and, eq } from 'drizzle-orm'
import { dateOnlyToStartOfDayInZone } from '../blocks/timezone.js'
import { businesses, stores } from '../db/schema.js'
import type { ToolContext } from './execute.js'

// Item 3.38: a price or fee "from 2027-01-01" starts when that day starts
// where the business is. Read as UTC it would start the evening before in
// Boston and be charged to that evening's orders. A value that carries a
// time already says which moment it means.
export async function effectiveFromLocalDay(ctx: ToolContext, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const date = patch.effective_at
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return patch
  const [store] =
    typeof patch.store_id === 'string'
      ? await ctx.db
          .select({ timezone: stores.timezone })
          .from(stores)
          .where(and(eq(stores.tenantId, ctx.tenantId), eq(stores.id, patch.store_id)))
      : []
  const [place] = store ? [store] : await ctx.db.select({ timezone: businesses.timezone }).from(businesses).where(eq(businesses.id, ctx.tenantId))
  return place ? { ...patch, effective_at: dateOnlyToStartOfDayInZone(date, place.timezone) } : patch
}
