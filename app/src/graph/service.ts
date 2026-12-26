import type { Pool, PoolClient } from 'pg'
import { catalogKey } from '../catalog/schemas.js'
import { notifyChangeRaw } from '../events/notify.js'

export interface GraphNode {
  nodeId: string
  label: string
  properties: Record<string, unknown>
}

function assertSafeLabel(label: string): void {
  catalogKey.parse(label)
}

// User- and AI-created entities and relations, without a migration (rule
// 3) — unlike core tables, which get real tables. Backed by two plain
// tables (graph_nodes, graph_edges; src/db/graph-schema.ts) rather than a
// dedicated graph extension: still one Postgres instance (rule 4), and a
// new label (entity type) is just a new value in a column, not a schema
// change. Every row carries tenant_id (rule 7), filtered in every query
// here. Traversal is plain joins / recursive CTEs, not a separate Cypher
// engine — sufficient for the one- and two-hop queries Stage 1 needs.
export class GraphLayer {
  constructor(
    private readonly pool: Pool,
    private readonly tenantId: string,
  ) {}

  // Item 3.12: the graph layer bypasses the Writer entirely (it isn't in
  // writeRegistry), so it has to do its own "same transaction as the
  // write" — a client checked out from the pool, not a bare
  // `pool.query`, so the insert/update and the pg_notify commit or roll
  // back together.
  private async withTransaction(fn: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await fn(client)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async createNode(label: string, nodeId: string, properties: Record<string, unknown> = {}): Promise<void> {
    assertSafeLabel(label)
    await this.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO graph_nodes (node_id, tenant_id, label, properties) VALUES ($1, $2, $3, $4)`,
        [nodeId, this.tenantId, label, JSON.stringify(properties)],
      )
      await notifyChangeRaw(client, { tenantId: this.tenantId, entityTypeKey: label, operation: 'create' })
    })
  }

  async createEdge(
    label: string,
    fromNodeId: string,
    toNodeId: string,
    properties: Record<string, unknown> = {},
  ): Promise<void> {
    assertSafeLabel(label)
    await this.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO graph_edges (tenant_id, label, from_node_id, to_node_id, properties)
         SELECT $1, $2, $3, $4, $5
         WHERE EXISTS (SELECT 1 FROM graph_nodes WHERE node_id = $3 AND tenant_id = $1)
           AND EXISTS (SELECT 1 FROM graph_nodes WHERE node_id = $4 AND tenant_id = $1)`,
        [this.tenantId, label, fromNodeId, toNodeId, JSON.stringify(properties)],
      )
      await notifyChangeRaw(client, { tenantId: this.tenantId, entityTypeKey: label, operation: 'create_edge' })
    })
  }

  async updateNode(nodeId: string, properties: Record<string, unknown>): Promise<void> {
    const keys = Object.keys(properties)
    if (keys.length === 0) return
    for (const key of keys) catalogKey.parse(key)
    const node = await this.getNode(nodeId)
    await this.withTransaction(async (client) => {
      await client.query(
        `UPDATE graph_nodes SET properties = properties || $1::jsonb WHERE node_id = $2 AND tenant_id = $3`,
        [JSON.stringify(properties), nodeId, this.tenantId],
      )
      await notifyChangeRaw(client, {
        tenantId: this.tenantId,
        entityTypeKey: node?.label ?? nodeId,
        operation: 'update',
      })
    })
  }

  async getNode(nodeId: string): Promise<GraphNode | null> {
    const result = await this.pool.query<{ node_id: string; label: string; properties: Record<string, unknown> }>(
      `SELECT node_id, label, properties FROM graph_nodes WHERE node_id = $1 AND tenant_id = $2`,
      [nodeId, this.tenantId],
    )
    const row = result.rows[0]
    if (!row) return null
    return { nodeId: row.node_id, label: row.label, properties: row.properties }
  }

  // The graph-layer half of a generated "search" tool (src/tools/execute.ts):
  // every node of this label whose properties match all of `filters`.
  async findNodesByLabel(label: string, filters: Record<string, unknown> = {}): Promise<GraphNode[]> {
    assertSafeLabel(label)
    const result = await this.pool.query<{ node_id: string; label: string; properties: Record<string, unknown> }>(
      `SELECT node_id, label, properties FROM graph_nodes
       WHERE tenant_id = $1 AND label = $2 AND properties @> $3::jsonb`,
      [this.tenantId, label, JSON.stringify(filters)],
    )
    return result.rows.map((row) => ({ nodeId: row.node_id, label: row.label, properties: row.properties }))
  }

  // Finds nodes reachable from `fromNodeId` by following one edge labeled
  // `edgeLabel`. Scoped to this one hop deliberately — a general
  // multi-hop traversal API isn't needed by anything in Stage 1 yet.
  async getNeighbors(fromNodeId: string, edgeLabel: string): Promise<GraphNode[]> {
    assertSafeLabel(edgeLabel)
    const result = await this.pool.query<{ node_id: string; label: string; properties: Record<string, unknown> }>(
      `SELECT n.node_id, n.label, n.properties
       FROM graph_edges e
       JOIN graph_nodes n ON n.node_id = e.to_node_id AND n.tenant_id = e.tenant_id
       WHERE e.from_node_id = $1 AND e.label = $2 AND e.tenant_id = $3`,
      [fromNodeId, edgeLabel, this.tenantId],
    )
    return result.rows.map((row) => ({ nodeId: row.node_id, label: row.label, properties: row.properties }))
  }

  // The acceptance case for item 1.6: one query that returns a core-table
  // dish together with the equipment used in its prep, which lives only
  // in the graph. The CTE runs the graph traversal and the dish read as a
  // single round trip, joined in Postgres — "queryable together with core
  // tables in one request" means one request, not one table.
  async getEquipmentForDish(dishId: string): Promise<{
    dish: Record<string, unknown>
    equipment: GraphNode[]
  } | null> {
    const result = await this.pool.query<Record<string, unknown>>(
      `WITH equipment_used AS (
         SELECT eq.node_id AS eq_node_id, eq.label AS eq_label, eq.properties AS eq_properties
         FROM graph_nodes t
         JOIN graph_edges ed ON ed.from_node_id = t.node_id AND ed.tenant_id = t.tenant_id AND ed.label = 'uses_equipment'
         JOIN graph_nodes eq ON eq.node_id = ed.to_node_id AND eq.tenant_id = ed.tenant_id
         WHERE t.tenant_id = $1::uuid AND t.label = 'prep_task' AND t.properties ->> 'dish_id' = $2
       )
       SELECT d.*, equipment_used.eq_node_id, equipment_used.eq_label, equipment_used.eq_properties
       FROM dishes d
       LEFT JOIN equipment_used ON true
       WHERE d.id::text = $2 AND d.tenant_id = $1::uuid`,
      [this.tenantId, dishId],
    )

    if (result.rows.length === 0) return null

    const { eq_node_id: _n, eq_label: _l, eq_properties: _p, ...dishColumns } = result.rows[0] as Record<
      string,
      unknown
    >
    const equipment = result.rows
      .filter((row) => row.eq_node_id)
      .map((row) => ({
        nodeId: String(row.eq_node_id),
        label: String(row.eq_label),
        properties: row.eq_properties as Record<string, unknown>,
      }))

    return { dish: dishColumns, equipment }
  }
}
