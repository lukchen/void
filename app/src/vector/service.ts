import { and, cosineDistance, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { env } from '../env.js'
import { entityEmbeddings } from '../db/schema.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class VectorError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VectorError'
  }
}

export interface ResolutionCandidate {
  entityId: string
  fieldKey: string
  text: string
  score: number
}

const OPENAI_EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings'
const EMBEDDING_MODEL = 'text-embedding-3-small'

// A thin fetch call rather than the `openai` npm package — the one thing
// this item needs from OpenAI is "turn text into a vector", and that's a
// single small HTTP request. Pulling in the full SDK for one endpoint
// would be a dependency this PR can't really justify (CLAUDE.md: "to add
// any dependency, justify it").
//
// One request for any number of texts (the API takes up to 2048 at a time).
const MAX_TEXTS_PER_REQUEST = 1000

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (!env.OPENAI_API_KEY) throw new VectorError('OPENAI_API_KEY is not set')
  const embeddings: number[][] = []
  for (let start = 0; start < texts.length; start += MAX_TEXTS_PER_REQUEST) {
    const input = texts.slice(start, start + MAX_TEXTS_PER_REQUEST)
    const response = await fetch(OPENAI_EMBEDDINGS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({ model: EMBEDDING_MODEL, input }),
      signal: AbortSignal.timeout(20_000),
    }).catch((error: unknown) => {
      throw new VectorError(`OpenAI embeddings request failed: ${error instanceof Error ? error.message : String(error)}`)
    })

    if (!response.ok) {
      const body = await response.text()
      throw new VectorError(`OpenAI embeddings request failed (${response.status}): ${body}`)
    }

    // The API returns them in input order.
    const parsed = (await response.json()) as { data: { embedding: number[] }[] }
    if (parsed.data.length !== input.length) throw new VectorError('OpenAI embeddings response had no embedding')
    embeddings.push(...parsed.data.map((entry) => entry.embedding))
  }
  return embeddings
}

export async function embedText(text: string): Promise<number[]> {
  const [embedding] = await embedTexts([text])
  if (!embedding) throw new VectorError('OpenAI embeddings response had no embedding')
  return embedding
}

export async function storeEmbeddings(
  db: Database,
  tenantId: string,
  entityTypeKey: string,
  entries: Array<{ entityId: string; fieldKey: string; text: string; embedding: number[] }>,
): Promise<void> {
  // 200 a statement: each carries a 1536-number vector.
  for (let start = 0; start < entries.length; start += 200) {
    await db
      .insert(entityEmbeddings)
      .values(entries.slice(start, start + 200).map((entry) => ({ tenantId, entityTypeKey, ...entry })))
      .onConflictDoUpdate({
        target: [entityEmbeddings.tenantId, entityEmbeddings.entityTypeKey, entityEmbeddings.entityId, entityEmbeddings.fieldKey],
        set: { text: sql`excluded.text`, embedding: sql`excluded.embedding` },
      })
  }
}

// Computes and stores the vector for one (entity, field) pair. Names are
// indexed without anyone calling this (resolve-names.ts); it is for any
// other text worth matching against.
export async function indexEntity(
  db: Database,
  tenantId: string,
  entityTypeKey: string,
  entityId: string,
  fieldKey: string,
  text: string,
): Promise<void> {
  await storeEmbeddings(db, tenantId, entityTypeKey, [{ entityId, fieldKey, text, embedding: await embedText(text) }])
}

// Returns candidate existing rows for a free-text name, ranked by
// similarity — never creates or merges anything itself. Whether a
// candidate is confident enough to act on is entirely the caller's call
// (human or AI); committing a merge is a separate, explicit write through
// the Writer (src/catalog/vector-entities.ts registers it as `confirm`
// tier), which is how "low-confidence matches do not auto-merge" (1.7's
// acceptance) holds without this function needing its own confidence
// threshold logic.
export async function resolveEntity(
  db: Database,
  tenantId: string,
  entityTypeKey: string,
  text: string,
  limit = 5,
): Promise<ResolutionCandidate[]> {
  const embedding = await embedText(text)
  const distance = cosineDistance(entityEmbeddings.embedding, embedding)

  const rows = await db
    .select({
      entityId: entityEmbeddings.entityId,
      fieldKey: entityEmbeddings.fieldKey,
      text: entityEmbeddings.text,
      distance,
    })
    .from(entityEmbeddings)
    .where(and(eq(entityEmbeddings.tenantId, tenantId), eq(entityEmbeddings.entityTypeKey, entityTypeKey)))
    .orderBy(sql`${distance}`)
    .limit(limit)

  // OpenAI embeddings are normalized, so cosine distance is in [0, 2];
  // a similarity score in [0, 1] (1 = identical direction) reads more
  // naturally to a caller deciding "is this confident enough".
  return rows.map((row) => ({
    entityId: row.entityId,
    fieldKey: row.fieldKey,
    text: row.text,
    score: 1 - Number(row.distance) / 2,
  }))
}
