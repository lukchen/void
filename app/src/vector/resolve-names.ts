import { and, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { entityAliases, entityEmbeddings } from '../db/schema.js'
import { type EntityNames, NAME_FIELD_KEYS } from '../entities/names.js'
import { env } from '../env.js'
import { embedTexts, resolveEntity, storeEmbeddings, VectorError } from './service.js'
import { textSimilarity } from './text-match.js'

type Database = NodePgDatabase<Record<string, unknown>>

export interface NameCandidate {
  entityId: string
  name: string
  // The name, alias or indexed text that matched.
  matchedText: string
  matchedBy: 'meaning' | 'text' | 'alias'
  score: number
}

export interface NameResolution {
  method: 'meaning_and_text' | 'text_only'
  note?: string
  candidates: NameCandidate[]
}

// Below this, shared letters are coincidence.
const MIN_TEXT_SCORE = 0.3

// Item 3.31: "index names automatically on create and update, and backfill
// existing rows". Done here, when names are about to be looked up, rather
// than on every write: a write never waits on (or fails because of) an
// outside service, and one path covers new rows, renames, undo, direct
// inserts and everything entered before this existed. Only names that are
// new or changed are sent, in one request.
async function syncNameIndex(db: Database, tenantId: string, entityTypeKey: string, rows: Map<string, EntityNames>): Promise<void> {
  const indexed = await db
    .select({ entityId: entityEmbeddings.entityId, fieldKey: entityEmbeddings.fieldKey, text: entityEmbeddings.text })
    .from(entityEmbeddings)
    .where(and(eq(entityEmbeddings.tenantId, tenantId), eq(entityEmbeddings.entityTypeKey, entityTypeKey)))
  const indexedText = new Map(indexed.map((row) => [`${row.entityId}:${row.fieldKey}`, row.text]))

  const wanted = [...rows.values()].flatMap((row) => Object.entries(row.names).map(([fieldKey, text]) => ({ entityId: row.id, fieldKey, text })))
  const outdated = wanted.filter((entry) => indexedText.get(`${entry.entityId}:${entry.fieldKey}`) !== entry.text)
  if (outdated.length > 0) {
    const embeddings = await embedTexts(outdated.map((entry) => entry.text))
    await storeEmbeddings(db, tenantId, entityTypeKey, outdated.map((entry, i) => ({ ...entry, embedding: embeddings[i]! })))
  }

  // A name that no longer exists (row undone, or the name cleared) must
  // not keep matching.
  const gone = indexed.filter((entry) => {
    const row = rows.get(entry.entityId)
    return !row || (NAME_FIELD_KEYS.has(entry.fieldKey) && !row.names[entry.fieldKey])
  })
  if (gone.length > 0) {
    const goneRows = [...new Set(gone.filter((entry) => !rows.has(entry.entityId)).map((entry) => entry.entityId))]
    const scope = and(eq(entityEmbeddings.tenantId, tenantId), eq(entityEmbeddings.entityTypeKey, entityTypeKey))
    if (goneRows.length > 0) await db.delete(entityEmbeddings).where(and(scope, inArray(entityEmbeddings.entityId, goneRows)))
    for (const entry of gone.filter((e) => rows.has(e.entityId))) {
      await db.delete(entityEmbeddings).where(and(scope, eq(entityEmbeddings.entityId, entry.entityId), eq(entityEmbeddings.fieldKey, entry.fieldKey)))
    }
  }
}

// Existing rows that may be the thing `text` names, best first. Never
// merges or creates; how confident is confident enough is the caller's.
export async function resolveByName(
  db: Database,
  tenantId: string,
  entityTypeKey: string,
  rows: Map<string, EntityNames>,
  text: string,
  limit = 5,
): Promise<NameResolution> {
  const best = new Map<string, NameCandidate>()
  const offer = (candidate: Omit<NameCandidate, 'name'>) => {
    const row = rows.get(candidate.entityId)
    if (!row) return
    const current = best.get(candidate.entityId)
    if (!current || candidate.score > current.score) best.set(candidate.entityId, { ...candidate, name: row.label })
  }

  for (const row of rows.values()) {
    for (const name of Object.values(row.names)) {
      const score = textSimilarity(text, name)
      if (score >= MIN_TEXT_SCORE) offer({ entityId: row.id, matchedText: name, matchedBy: 'text', score })
    }
  }
  const aliases = await db
    .select({ entityId: entityAliases.entityId, text: entityAliases.aliasText })
    .from(entityAliases)
    .where(and(eq(entityAliases.tenantId, tenantId), eq(entityAliases.entityTypeKey, entityTypeKey)))
  for (const alias of aliases) {
    const score = textSimilarity(text, alias.text)
    if (score >= MIN_TEXT_SCORE) offer({ entityId: alias.entityId, matchedText: alias.text, matchedBy: 'alias', score })
  }

  let note: string | undefined
  if (!env.OPENAI_API_KEY) {
    note = 'Matched by spelling only: no OPENAI_API_KEY is set, so a name in another language or a different word for the same thing is not found. Search by the other name too before creating a new row.'
  } else {
    try {
      await syncNameIndex(db, tenantId, entityTypeKey, rows)
      for (const match of await resolveEntity(db, tenantId, entityTypeKey, text, limit * 2)) {
        offer({ entityId: match.entityId, matchedText: match.text, matchedBy: 'meaning', score: match.score })
      }
    } catch (error) {
      // Offline, out of quota, a revoked key: still answer, and say what
      // the answer is missing. The detail goes to the log, not the caller.
      if (!(error instanceof VectorError) && !(error instanceof TypeError)) throw error
      console.error('[resolve_entity] embeddings unavailable', error.message)
      note = 'Matched by spelling only: the embedding service could not be reached, so a name in another language or a different word for the same thing may be missed.'
    }
  }

  return {
    method: note ? 'text_only' : 'meaning_and_text',
    ...(note ? { note } : {}),
    candidates: [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit),
  }
}

