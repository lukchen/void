import { randomUUID } from 'node:crypto'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { env } from '../src/env.js'
import type { NameResolution } from '../src/vector/resolve-names.js'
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
//
// Answers any number of texts per request, by what each text is about.
function mockEmbeddings(vectorOf: (text: string) => number[]) {
  const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
    const { input } = JSON.parse(init.body) as { input: string[] }
    return { ok: true, json: async () => ({ data: input.map((text) => ({ embedding: vectorOf(text) })) }) } as Response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const BRISKET = /牛腩|brisket/i
const brisketOrNot = (text: string) => (BRISKET.test(text) ? fakeVector(1, 0, 0) : fakeVector(0, 1, 0))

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

  async function createBrisket(ctx: ToolContext) {
    const record = (await executeTool(ctx, 'create_ingredient', { name_zh: '牛腩', name_en: 'beef brisket', base_unit: 'lb' })) as any
    return record.rowId as string
  }
  const resolve = async (ctx: ToolContext, text: string) =>
    (await executeTool(ctx, 'resolve_entity', { entity_type_key: 'ingredient', text })) as NameResolution

  test('a name is found without anyone indexing it, and only new or changed names are sent again', async () => {
    const { ctx } = await setUpTenant()
    const brisket = await createBrisket(ctx)
    const fetchMock = mockEmbeddings(brisketOrNot)

    const found = await resolve(ctx, 'BRISKET PT CUT')
    expect(found.method).toBe('meaning_and_text')
    expect(found.candidates[0]).toMatchObject({ entityId: brisket, name: '牛腩 / beef brisket' })
    expect(found.candidates[0]!.score).toBeGreaterThan(0.9)
    expect(fetchMock).toHaveBeenCalledTimes(2) // both names in one request, then the question

    await resolve(ctx, 'BRISKET PT CUT')
    expect(fetchMock).toHaveBeenCalledTimes(3)

    await executeTool(ctx, 'update_ingredient', { id: brisket, name_en: 'tofu' })
    await resolve(ctx, 'BRISKET PT CUT')
    expect(JSON.parse(fetchMock.mock.calls[3]![1].body).input).toEqual(['tofu'])
  })

  test('an unrelated name scores low', async () => {
    const { ctx } = await setUpTenant()
    await createBrisket(ctx)
    mockEmbeddings((text) => (text === 'napkins' ? fakeVector(-1, 0, 0) : fakeVector(1, 0, 0)))
    expect((await resolve(ctx, 'napkins')).candidates[0]!.score).toBeLessThan(0.1)
  })

  test('without an API key it matches by spelling and says so', async () => {
    const { ctx } = await setUpTenant()
    const brisket = await createBrisket(ctx)
    await executeTool(ctx, 'create_ingredient', { name_zh: '牛肉丸', name_en: 'beef balls', base_unit: 'lb' })
    ;(env as { OPENAI_API_KEY?: string }).OPENAI_API_KEY = undefined

    const found = await resolve(ctx, 'BEEF BRISKET BNLS')
    expect(found.method).toBe('text_only')
    expect(found.note).toContain('spelling only')
    expect(found.candidates[0]!.entityId).toBe(brisket)
    expect((await resolve(ctx, '去骨牛腩')).candidates[0]!.entityId).toBe(brisket)
    expect((await resolve(ctx, 'napkins')).candidates).toEqual([])
  })

  test('when the embedding service fails it still answers, and says what is missing', async () => {
    const { ctx } = await setUpTenant()
    const brisket = await createBrisket(ctx)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429, text: async () => 'quota' }) as Response))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const found = await resolve(ctx, 'beef brisket')
    log.mockRestore()
    expect(found).toMatchObject({ method: 'text_only', candidates: [{ entityId: brisket, score: 1 }] })
    expect(found.note).not.toContain('quota')
  })

  test('index_entity adds text beyond the names; a row that is gone stops matching', async () => {
    const { ctx } = await setUpTenant()
    const brisket = await createBrisket(ctx)
    mockEmbeddings((text) => (/IBP/.test(text) ? fakeVector(0, 0, 1) : fakeVector(1, 0, 0)))
    for (const entityId of [brisket, randomUUID()]) {
      const indexed = await executeTool(ctx, 'index_entity', { entity_type_key: 'ingredient', entity_id: entityId, field_key: 'spec', text: 'IBP 120' })
      expect(indexed).toEqual({ status: 'indexed' })
    }
    const found = await resolve(ctx, 'IBP')
    expect(found.candidates.map((c) => c.entityId)).toEqual([brisket])
    expect(found.candidates[0]!.matchedText).toBe('IBP 120')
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
