import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// The graph layer (rule 4), plain tables instead of a dedicated graph
// extension: still one Postgres instance, still no second query builder,
// and every environment that can run Postgres can run this — no custom
// server build. Traversal is recursive CTEs / joins over `graphEdges`
// (src/graph/service.ts), not a separate Cypher engine. Registering a new
// label (entity type) never needs a migration (rule 3) — it's just a new
// value in the `label` column.
export const graphNodes = pgTable('graph_nodes', {
  nodeId: uuid('node_id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  label: text('label').notNull(),
  properties: jsonb('properties').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const graphEdges = pgTable('graph_edges', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  label: text('label').notNull(),
  fromNodeId: uuid('from_node_id').notNull(),
  toNodeId: uuid('to_node_id').notNull(),
  properties: jsonb('properties').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
