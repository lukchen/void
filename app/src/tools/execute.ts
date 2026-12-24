import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import type { Catalog } from '../catalog/service.js'
import { GraphLayer, type GraphNode } from '../graph/service.js'
import { idColumn, resolveTable, tenantIdColumn, toColumnValues, writeRegistry } from '../writer/registry.js'
import { Writer } from '../writer/service.js'
import type { ToolOperation } from './generate.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

export interface ToolContext {
  db: Database
  pool: Pool
  tenantId: string
  catalog: Catalog
}

const OPERATIONS: ToolOperation[] = ['create', 'read', 'update', 'search']

function parseToolName(toolName: string): { operation: ToolOperation; entityTypeKey: string } {
  for (const operation of OPERATIONS) {
    const prefix = `${operation}_`
    if (toolName.startsWith(prefix)) return { operation, entityTypeKey: toolName.slice(prefix.length) }
  }
  throw new ToolError(`unrecognized tool "${toolName}"`)
}

// The dispatcher every generated tool call goes through — no tool here
// ever accepts or runs raw SQL (rule 4); a core-table entity routes
// through Writer (so create/update land in `pending` per their catalog
// risk tier, rule 8) or a direct typed read; a graph-layer entity (one
// with no table in writeRegistry) routes through GraphLayer instead.
export async function executeTool(ctx: ToolContext, toolName: string, input: Record<string, unknown>): Promise<unknown> {
  const { operation, entityTypeKey } = parseToolName(toolName)

  const entityType = await ctx.catalog.getEntityType(entityTypeKey)
  if (!entityType) throw new ToolError(`no entity type "${entityTypeKey}" in the catalog`)

  if (entityTypeKey in writeRegistry) return executeCoreTool(ctx, operation, entityTypeKey, input)
  return executeGraphTool(ctx, operation, entityTypeKey, input)
}

async function executeCoreTool(
  ctx: ToolContext,
  operation: ToolOperation,
  entityTypeKey: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  switch (operation) {
    case 'create': {
      const writer = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
      return writer.propose({ entityTypeKey, operation: 'create', patch: input, proposedBy: 'ai' })
    }
    case 'update': {
      const { id, ...patch } = input
      if (typeof id !== 'string') throw new ToolError('"update" requires an "id"')
      const writer = new Writer(ctx.db, ctx.tenantId, ctx.catalog)
      return writer.propose({ entityTypeKey, operation: 'update', rowId: id, patch, proposedBy: 'ai' })
    }
    case 'read': {
      const id = input.id
      if (typeof id !== 'string') throw new ToolError('"read" requires an "id"')
      const table = resolveTable(entityTypeKey)
      const [row] = await (ctx.db as any)
        .select()
        .from(table)
        .where(and(eq(tenantIdColumn(table), ctx.tenantId), eq(idColumn(table), id)))
        .limit(1)
      return row ?? null
    }
    case 'search': {
      const table = resolveTable(entityTypeKey)
      const values = toColumnValues(table, input)
      const conditions = [eq(tenantIdColumn(table), ctx.tenantId)]
      for (const [jsName, value] of Object.entries(values)) {
        conditions.push(eq((table as any)[jsName], value))
      }
      return (ctx.db as any)
        .select()
        .from(table)
        .where(and(...conditions))
        .limit(100)
    }
  }
}

async function executeGraphTool(
  ctx: ToolContext,
  operation: ToolOperation,
  entityTypeKey: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const graph = new GraphLayer(ctx.pool, ctx.tenantId)

  switch (operation) {
    case 'create': {
      const nodeId = randomUUID()
      await graph.createNode(entityTypeKey, nodeId, input)
      return { nodeId, label: entityTypeKey, properties: input } satisfies GraphNode
    }
    case 'read': {
      const id = input.id
      if (typeof id !== 'string') throw new ToolError('"read" requires an "id"')
      return graph.getNode(id)
    }
    case 'update': {
      const { id, ...patch } = input
      if (typeof id !== 'string') throw new ToolError('"update" requires an "id"')
      await graph.updateNode(id, patch)
      return graph.getNode(id)
    }
    case 'search': {
      return graph.findNodesByLabel(entityTypeKey, input)
    }
  }
}
