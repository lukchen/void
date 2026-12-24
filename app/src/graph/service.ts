import type { Pool, PoolClient } from 'pg'
import { catalogKey } from '../catalog/schemas.js'

const GRAPH_NAME = 'void_graph'

export interface GraphNode {
  nodeId: string
  label: string
  properties: Record<string, unknown>
}

// AGE requires `LOAD 'age'` plus `ag_catalog` on the search_path for
// every session that calls a graph function — that's per-connection
// state, so every graph operation runs the setup and the actual query on
// the SAME pooled connection, not through the shared drizzle `db` (whose
// pool may hand out a different, unprepared connection per call).
async function withAgeConnection<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query(`LOAD 'age'; SET search_path = ag_catalog, "$user", public;`)
    return await run(client)
  } finally {
    client.release()
  }
}

function assertSafeLabel(label: string): void {
  // Labels are interpolated directly into Cypher query text (AGE's
  // cypher() requires its query argument to be a literal, not a bind
  // parameter — only the params map can be dynamic). Restricting labels
  // to the same charset as catalog keys makes that interpolation safe.
  catalogKey.parse(label)
}

// AGE doesn't support passing a whole properties object as a single
// parameter in a CREATE clause ("properties in a CREATE clause as a
// parameter is not supported") — only individual scalar values referenced
// by name inside an explicit `{key: $key, ...}` literal. So the property
// *keys* get interpolated into the Cypher text (validated with the same
// charset as labels/catalog keys) while each *value* stays a genuine bind
// parameter, passed as a flat top-level params map.
function cypherPropsLiteral(properties: Record<string, unknown>): string {
  const keys = Object.keys(properties)
  for (const key of keys) catalogKey.parse(key)
  return `{${keys.map((key) => `${key}: $${key}`).join(', ')}}`
}

// AGE prints a vertex/edge back as its JSON properties followed by a
// `::vertex` / `::edge` type annotation. Stripping that suffix and
// parsing the rest is the documented way to read a value back out.
function parseAgtype(raw: string): { id: string; label: string; properties: Record<string, unknown> } {
  const json = raw.replace(/::\w+$/, '')
  const parsed = JSON.parse(json)
  return { id: String(parsed.id), label: parsed.label, properties: parsed.properties }
}

// User- and AI-created entities and relations, without a migration (rule
// 3) — unlike core tables, which get real tables. Every vertex and edge
// in the one shared `void_graph` AGE graph carries tenant_id as a
// property (rule 7), filtered in every query here.
export class GraphLayer {
  constructor(
    private readonly pool: Pool,
    private readonly tenantId: string,
  ) {}

  async createNode(label: string, nodeId: string, properties: Record<string, unknown> = {}): Promise<void> {
    assertSafeLabel(label)
    const allProperties = { ...properties, tenant_id: this.tenantId, node_id: nodeId }

    await withAgeConnection(this.pool, (client) =>
      client.query(
        `SELECT * FROM cypher('${GRAPH_NAME}', $$
           CREATE (n:${label} ${cypherPropsLiteral(allProperties)})
           RETURN n
         $$, $1::agtype) AS (n agtype)`,
        [JSON.stringify(allProperties)],
      ),
    )
  }

  async createEdge(
    label: string,
    fromNodeId: string,
    toNodeId: string,
    properties: Record<string, unknown> = {},
  ): Promise<void> {
    assertSafeLabel(label)
    const edgeProperties = { ...properties, tenant_id: this.tenantId }
    const params = {
      from_id: fromNodeId,
      to_id: toNodeId,
      ...edgeProperties,
    }

    await withAgeConnection(this.pool, (client) =>
      client.query(
        `SELECT * FROM cypher('${GRAPH_NAME}', $$
           MATCH (a {node_id: $from_id, tenant_id: $tenant_id}), (b {node_id: $to_id, tenant_id: $tenant_id})
           CREATE (a)-[e:${label} ${cypherPropsLiteral(edgeProperties)}]->(b)
           RETURN e
         $$, $1::agtype) AS (e agtype)`,
        [JSON.stringify(params)],
      ),
    )
  }

  async updateNode(nodeId: string, properties: Record<string, unknown>): Promise<void> {
    const keys = Object.keys(properties)
    if (keys.length === 0) return
    for (const key of keys) catalogKey.parse(key)
    const setClause = keys.map((key) => `n.${key} = $${key}`).join(', ')
    const params = { node_id: nodeId, tenant_id: this.tenantId, ...properties }

    await withAgeConnection(this.pool, (client) =>
      client.query(
        `SELECT * FROM cypher('${GRAPH_NAME}', $$
           MATCH (n {node_id: $node_id, tenant_id: $tenant_id})
           SET ${setClause}
           RETURN n
         $$, $1::agtype) AS (n agtype)`,
        [JSON.stringify(params)],
      ),
    )
  }

  async getNode(nodeId: string): Promise<GraphNode | null> {
    const params = { node_id: nodeId, tenant_id: this.tenantId }

    const result = await withAgeConnection(this.pool, (client) =>
      client.query<{ n: string }>(
        `SELECT * FROM cypher('${GRAPH_NAME}', $$
           MATCH (n {node_id: $node_id, tenant_id: $tenant_id})
           RETURN n
         $$, $1::agtype) AS (n agtype)`,
        [JSON.stringify(params)],
      ),
    )

    const row = result.rows[0]
    if (!row) return null
    const parsed = parseAgtype(row.n)
    const { tenant_id: _tenantId, node_id: parsedNodeId, ...rest } = parsed.properties
    return { nodeId: String(parsedNodeId), label: parsed.label, properties: rest }
  }

  // The graph-layer half of a generated "search" tool (src/tools/execute.ts):
  // every node of this label whose properties match all of `filters`.
  async findNodesByLabel(label: string, filters: Record<string, unknown> = {}): Promise<GraphNode[]> {
    assertSafeLabel(label)
    const allFilters = { ...filters, tenant_id: this.tenantId }

    const result = await withAgeConnection(this.pool, (client) =>
      client.query<{ n: string }>(
        `SELECT * FROM cypher('${GRAPH_NAME}', $$
           MATCH (n:${label} ${cypherPropsLiteral(allFilters)})
           RETURN n
         $$, $1::agtype) AS (n agtype)`,
        [JSON.stringify(allFilters)],
      ),
    )

    return result.rows.map((row) => {
      const parsed = parseAgtype(row.n)
      const { tenant_id: _tenantId, node_id: parsedNodeId, ...rest } = parsed.properties
      return { nodeId: String(parsedNodeId), label: parsed.label, properties: rest }
    })
  }

  // Finds nodes reachable from `fromNodeId` by following one edge labeled
  // `edgeLabel`. Scoped to this one hop deliberately — a general
  // multi-hop traversal API isn't needed by anything in Stage 1 yet.
  async getNeighbors(fromNodeId: string, edgeLabel: string): Promise<GraphNode[]> {
    assertSafeLabel(edgeLabel)
    const params = { from_id: fromNodeId, tenant_id: this.tenantId }

    const result = await withAgeConnection(this.pool, (client) =>
      client.query<{ b: string }>(
        `SELECT * FROM cypher('${GRAPH_NAME}', $$
           MATCH (a {node_id: $from_id, tenant_id: $tenant_id})-[:${edgeLabel}]->(b {tenant_id: $tenant_id})
           RETURN b
         $$, $1::agtype) AS (b agtype)`,
        [JSON.stringify(params)],
      ),
    )

    return result.rows.map((row) => {
      const parsed = parseAgtype(row.b)
      const { tenant_id: _tenantId, node_id: parsedNodeId, ...rest } = parsed.properties
      return { nodeId: String(parsedNodeId), label: parsed.label, properties: rest }
    })
  }

  // The acceptance case for item 1.6: one query that returns a core-table
  // dish together with the equipment used in its prep, which lives only
  // in the graph. The CTE runs the Cypher traversal and the dish read as
  // a single round trip, joined in Postgres — "queryable together with
  // core tables in one request" means one request, not one table.
  async getEquipmentForDish(dishId: string): Promise<{
    dish: Record<string, unknown>
    equipment: GraphNode[]
  } | null> {
    const params = { dish_id: dishId, tenant_id: this.tenantId }

    const result = await withAgeConnection(this.pool, (client) =>
      client.query<{ equipment: string } & Record<string, unknown>>(
        `WITH equipment_used AS (
           SELECT * FROM cypher('${GRAPH_NAME}', $$
             MATCH (t:prep_task {dish_id: $dish_id, tenant_id: $tenant_id})-[:uses_equipment]->(e:equipment)
             RETURN e
           $$, $1::agtype) AS (equipment agtype)
         )
         SELECT d.*, equipment_used.equipment
         FROM dishes d
         LEFT JOIN equipment_used ON true
         WHERE d.id = $2 AND d.tenant_id = $3`,
        [JSON.stringify(params), dishId, this.tenantId],
      ),
    )

    if (result.rows.length === 0) return null

    const { equipment: _ignored, ...dishColumns } = result.rows[0] as Record<string, unknown>
    const equipment = result.rows
      .filter((row) => row.equipment)
      .map((row) => {
        const parsed = parseAgtype(row.equipment)
        const { tenant_id: _tenantId, node_id: parsedNodeId, ...rest } = parsed.properties
        return { nodeId: String(parsedNodeId), label: parsed.label, properties: rest }
      })

    return { dish: dishColumns, equipment }
  }
}
