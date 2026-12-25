import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { registerEntityAliasEntityType } from '../src/catalog/vector-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { env } from '../src/env.js'
import { embedText, indexEntity, resolveEntity, VectorError } from '../src/vector/service.js'
import { Writer } from '../src/writer/service.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerEntityAliasEntityType(catalog)
  const writer = new Writer(db, tenantId, catalog)
  return { tenantId, writer }
}

// A 1536-dim vector (item 1.7's fixed embedding size) with a short,
// hand-chosen prefix and zeros after — real OpenAI vectors are never this
// sparse, but cosine distance only cares about direction, so a short
// distinguishing prefix is enough to make ranking predictable without
// hitting the real API in every unit test.
function fakeVector(...prefix: number[]): number[] {
  return [...prefix, ...Array(1536 - prefix.length).fill(0)]
}

function mockEmbeddingResponses(...vectors: number[][]) {
  const fetchMock = vi.fn()
  for (const vector of vectors) {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: [{ embedding: vector }] }),
    })
  }
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('Vector index and entity resolution (item 1.7)', () => {
  // embedText checks for a key before ever calling fetch (a real safety
  // check, not test scaffolding) — so even with fetch mocked, these tests
  // need *some* value present. A fixed placeholder, restored after, keeps
  // them from silently depending on whatever real key happens to be in
  // the environment they run in (CI has none at all).
  let originalKey: string | undefined
  beforeAll(() => {
    originalKey = env.OPENAI_API_KEY
    ;(env as { OPENAI_API_KEY?: string }).OPENAI_API_KEY = 'test-key'
  })
  afterAll(() => {
    ;(env as { OPENAI_API_KEY?: string }).OPENAI_API_KEY = originalKey
  })

  test('resolveEntity ranks the closer stored vector first', async () => {
    const tenantId = randomUUID()
    const beefBrisketId = randomUUID()
    const chickenBreastId = randomUUID()

    mockEmbeddingResponses(
      fakeVector(0.99, 0.14), // indexed: 牛腩
      fakeVector(-1, 0), // indexed: 鸡胸肉 (opposite direction — far from the query)
      fakeVector(1, 0), // query: "beef brisket"
    )

    await indexEntity(db, tenantId, 'ingredient', beefBrisketId, 'name_zh', '牛腩')
    await indexEntity(db, tenantId, 'ingredient', chickenBreastId, 'name_zh', '鸡胸肉')

    const candidates = await resolveEntity(db, tenantId, 'ingredient', 'beef brisket')

    expect(candidates[0]?.entityId).toBe(beefBrisketId)
    expect(candidates[0]?.text).toBe('牛腩')
    expect(candidates.map((c) => c.entityId)).toContain(chickenBreastId)
    expect(candidates[0]!.score).toBeGreaterThan(candidates.find((c) => c.entityId === chickenBreastId)!.score)
  })

  test('re-indexing the same entity and field overwrites rather than duplicating', async () => {
    const tenantId = randomUUID()
    const entityId = randomUUID()

    mockEmbeddingResponses(fakeVector(1, 0), fakeVector(0, 1), fakeVector(0, 1))

    await indexEntity(db, tenantId, 'ingredient', entityId, 'name_zh', '旧名字')
    await indexEntity(db, tenantId, 'ingredient', entityId, 'name_zh', '新名字')

    const candidates = await resolveEntity(db, tenantId, 'ingredient', 'query')

    const matches = candidates.filter((c) => c.entityId === entityId)
    expect(matches).toHaveLength(1)
    expect(matches[0]?.text).toBe('新名字')
  })

  test('resolveEntity only returns candidates for the same tenant and entity type', async () => {
    const tenantA = randomUUID()
    const tenantB = randomUUID()
    const ingredientId = randomUUID()
    const supplierId = randomUUID()

    mockEmbeddingResponses(
      fakeVector(1, 0), // tenant A, ingredient
      fakeVector(1, 0), // tenant B, ingredient (different tenant — must not leak into tenant A's results)
      fakeVector(1, 0), // tenant A, supplier (different entity type — must not leak into 'ingredient' results)
      fakeVector(1, 0), // query
    )

    await indexEntity(db, tenantA, 'ingredient', ingredientId, 'name_zh', 'tenant A ingredient')
    await indexEntity(db, tenantB, 'ingredient', randomUUID(), 'name_zh', 'tenant B ingredient')
    await indexEntity(db, tenantA, 'supplier', supplierId, 'name_zh', 'tenant A supplier')

    const candidates = await resolveEntity(db, tenantA, 'ingredient', 'query')

    expect(candidates).toHaveLength(1)
    expect(candidates[0]?.entityId).toBe(ingredientId)
  })

  test('embedText throws VectorError rather than calling OpenAI when the key is missing', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const original = env.OPENAI_API_KEY
    ;(env as { OPENAI_API_KEY?: string }).OPENAI_API_KEY = undefined

    await expect(embedText('anything')).rejects.toThrow(VectorError)
    expect(fetchMock).not.toHaveBeenCalled()
    ;(env as { OPENAI_API_KEY?: string }).OPENAI_API_KEY = original
  })

  test('a failed OpenAI request surfaces as VectorError, not a raw fetch error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'invalid api key' }),
    )
    await expect(embedText('anything')).rejects.toThrow(VectorError)
  })

  test('creating an entity_alias always lands in pending, even for a high-confidence match', async () => {
    const { tenantId, writer } = await setUpTenant()
    const entityId = randomUUID()

    const record = await writer.propose({
      entityTypeKey: 'entity_alias',
      operation: 'create',
      patch: {
        entity_type_key: 'ingredient',
        entity_id: entityId,
        alias_text: 'beef brisket',
        details: { score: 0.98 },
      },
      proposedBy: 'ai',
    })

    expect(record.status).toBe('pending')
  })
})

// Runs against the real OpenAI API — skipped automatically where
// OPENAI_API_KEY isn't set (CI has no such secret; this is deliberately
// not mocked there, unlike the suite above, since it's the one place that
// actually validates 1.7's acceptance claim: real cross-lingual embeddings
// resolve 牛腩 and "beef brisket" as the same thing). Costs a few hundredths
// of a cent per run (see plan/history.md's pricing note).
describe.skipIf(!process.env.OPENAI_API_KEY)('Vector index and entity resolution (item 1.7) — real OpenAI API', () => {
  test('牛腩 and "beef brisket" resolve as the same ingredient with high confidence', async () => {
    const tenantId = randomUUID()
    const beefBrisketId = randomUUID()
    const unrelatedId = randomUUID()

    await indexEntity(db, tenantId, 'ingredient', beefBrisketId, 'name_zh', '牛腩')
    await indexEntity(db, tenantId, 'ingredient', unrelatedId, 'name_zh', '干香菇')

    const candidates = await resolveEntity(db, tenantId, 'ingredient', 'beef brisket')

    expect(candidates[0]?.entityId).toBe(beefBrisketId)
    expect(candidates[0]!.score).toBeGreaterThan(0.5)
  }, 30000)
})
