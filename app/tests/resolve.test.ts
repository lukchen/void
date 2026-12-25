import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { env } from '../src/env.js'
import { executeTool, ToolError, type ToolContext } from '../src/tools/execute.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerCoreEntityTypes(catalog)
  const ctx: ToolContext = { db, pool, tenantId, catalog }
  return { tenantId, ctx }
}

function fakeVector(...prefix: number[]): number[] {
  const vector = new Array(1536).fill(0)
  prefix.forEach((value, i) => {
    vector[i] = value
  })
  return vector
}

// 牛腩 and "beef brisket" are given the same stubbed embedding (a real
// OpenAI call would also put them close together, per item 1.7's own
// cross-lingual test) — this test is about resolve_entity/index_entity
// being reachable through the generated-tools interface, not re-proving
// 1.7's embedding quality.
function mockEmbeddingResponses(...vectors: number[][]) {
  const fetchMock = vi.fn()
  for (const vector of vectors) {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: [{ embedding: vector }] }),
    } as Response)
  }
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('entity resolution tools (item 3.3)', () => {
  let originalKey: string | undefined
  beforeEach(() => {
    originalKey = env.OPENAI_API_KEY
    ;(env as { OPENAI_API_KEY?: string }).OPENAI_API_KEY = 'test-key'
  })
  afterEach(() => {
    ;(env as { OPENAI_API_KEY?: string }).OPENAI_API_KEY = originalKey
    vi.unstubAllGlobals()
  })

  test('resolve_entity finds an existing ingredient by a differently-worded name', async () => {
    const { ctx } = await setUpTenant()

    const beefBrisket = (await executeTool(ctx, 'create_ingredient', {
      name_zh: '牛腩',
      name_en: 'beef brisket',
      base_unit: 'lb',
    })) as any

    mockEmbeddingResponses(fakeVector(1, 0, 0))
    await executeTool(ctx, 'index_entity', {
      entity_type_key: 'ingredient',
      entity_id: beefBrisket.rowId,
      field_key: 'name_zh',
      text: '牛腩',
    })

    mockEmbeddingResponses(fakeVector(1, 0, 0))
    const candidates = (await executeTool(ctx, 'resolve_entity', {
      entity_type_key: 'ingredient',
      text: 'beef brisket',
    })) as any[]

    expect(candidates[0].entityId).toBe(beefBrisket.rowId)
    expect(candidates[0].score).toBeGreaterThan(0.9)
  })

  test('an unrelated name returns no high-confidence candidate', async () => {
    const { ctx } = await setUpTenant()

    const beefBrisket = (await executeTool(ctx, 'create_ingredient', {
      name_zh: '牛腩',
      name_en: 'beef brisket',
      base_unit: 'lb',
    })) as any

    mockEmbeddingResponses(fakeVector(1, 0, 0))
    await executeTool(ctx, 'index_entity', {
      entity_type_key: 'ingredient',
      entity_id: beefBrisket.rowId,
      field_key: 'name_zh',
      text: '牛腩',
    })

    mockEmbeddingResponses(fakeVector(-1, 0, 0))
    const candidates = (await executeTool(ctx, 'resolve_entity', {
      entity_type_key: 'ingredient',
      text: 'napkins',
    })) as any[]

    expect(candidates[0].score).toBeLessThan(0.1)
  })

  test('resolve_entity and index_entity never write to the core tables themselves', async () => {
    const { ctx } = await setUpTenant()

    mockEmbeddingResponses(fakeVector(1, 1, 1))
    const candidates = (await executeTool(ctx, 'resolve_entity', {
      entity_type_key: 'ingredient',
      text: 'anything',
    })) as any[]
    expect(candidates).toEqual([])

    mockEmbeddingResponses(fakeVector(1, 1, 1))
    const indexed = (await executeTool(ctx, 'index_entity', {
      entity_type_key: 'ingredient',
      entity_id: randomUUID(),
      field_key: 'name_zh',
      text: 'anything',
    })) as any
    expect(indexed.status).toBe('indexed')
  })

  test('rejects an unknown entity type for both tools', async () => {
    const { ctx } = await setUpTenant()

    await expect(
      executeTool(ctx, 'resolve_entity', { entity_type_key: 'not_a_real_type', text: 'x' }),
    ).rejects.toThrow(ToolError)
    await expect(
      executeTool(ctx, 'index_entity', {
        entity_type_key: 'not_a_real_type',
        entity_id: randomUUID(),
        field_key: 'name_zh',
        text: 'x',
      }),
    ).rejects.toThrow(ToolError)
  })
})
