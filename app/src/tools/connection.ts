import { asc, eq } from 'drizzle-orm'
import { businesses, stores } from '../db/business-schema.js'
import { ToolError, type ToolContext } from './execute.js'
import type { ToolDefinition } from './generate.js'

// Item 3.30: "a tool that says which business and store the AI is
// connected to". A connection is to one business; it is never limited to
// one store, so every store is listed rather than implying otherwise.
export const GET_CONNECTION_TOOL_DEFINITION: ToolDefinition = {
  name: 'get_connection',
  entityTypeKey: '*',
  operation: 'read',
  description:
    'Which business this connection reads and writes right now, and its stores. Call it first, and again whenever the user mentions switching business. 当前连接的是哪个商户、有哪些门店。',
  inputSchema: { type: 'object', properties: {}, required: [] },
}

export async function executeGetConnection(ctx: ToolContext) {
  const [business] = await ctx.db
    .select({
      id: businesses.id,
      name: businesses.name,
      currency: businesses.currency,
      timezone: businesses.timezone,
      defaultLanguage: businesses.defaultLanguage,
    })
    .from(businesses)
    .where(eq(businesses.id, ctx.tenantId))
    .limit(1)
  if (!business) throw new ToolError('The business this connection was made for no longer exists. Open Void in a browser to set one up or choose another.')
  const storeRows = await ctx.db
    .select({ id: stores.id, name: stores.name, timezone: stores.timezone, active: stores.active })
    .from(stores)
    .where(eq(stores.tenantId, ctx.tenantId))
    .orderBy(asc(stores.createdAt))
  return { business, stores: storeRows, connectedAs: ctx.actorId ?? 'ai' }
}
