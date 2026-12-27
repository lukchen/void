import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { provenance, rawFiles } from '../db/schema.js'
import {
  type ManualProvenanceInput,
  type RawFileInput,
  type RawFileProvenanceInput,
  manualProvenanceInput,
  rawFileInput,
  rawFileProvenanceInput,
} from './schemas.js'

type Database = NodePgDatabase<Record<string, unknown>>

function assertInserted<T>(row: T | undefined): T {
  if (!row) throw new Error('insert returned no row')
  return row
}

export interface ResolvedProvenance {
  source: 'raw_file' | 'manual'
  rawFile?: {
    id: string
    kind: string
    originalName: string
    mimeType: string
    content: Buffer | null
    url: string | null
    receivedAt: Date
  }
  locator?: string
  enteredBy?: string
  enteredAt: Date
  note?: string
}

// Every call here is an insert, never an update (rule 9: raw files are
// never mutated). There is deliberately no delete method — correcting a
// mistake means storing a new raw file with `supersedesId` pointing at
// the old one, which is left exactly as it was.
export class Provenance {
  constructor(
    private readonly db: Database,
    private readonly tenantId: string,
  ) {}

  async storeRawFile(input: RawFileInput) {
    const parsed = rawFileInput.parse(input)
    const [row] = await this.db
      .insert(rawFiles)
      .values({
        tenantId: this.tenantId,
        kind: parsed.kind,
        originalName: parsed.originalName,
        mimeType: parsed.mimeType,
        content: parsed.content,
        supersedesId: parsed.supersedesId,
      })
      .returning()
    return assertInserted(row)
  }

  async recordManual(input: ManualProvenanceInput) {
    const parsed = manualProvenanceInput.parse(input)
    const [row] = await this.db
      .insert(provenance)
      .values({
        tenantId: this.tenantId,
        source: 'manual',
        enteredBy: parsed.enteredBy,
        note: parsed.note,
      })
      .returning()
    return assertInserted(row)
  }

  async recordFromRawFile(input: RawFileProvenanceInput) {
    const parsed = rawFileProvenanceInput.parse(input)
    const [row] = await this.db
      .insert(provenance)
      .values({
        tenantId: this.tenantId,
        source: 'raw_file',
        rawFileId: parsed.rawFileId,
        locator: parsed.locator,
        note: parsed.note,
      })
      .returning()
    return assertInserted(row)
  }

  // "Through one API call": joins provenance to its raw file (when
  // present) in a single query, rather than making the caller fetch the
  // raw file separately.
  async resolve(provenanceId: string): Promise<ResolvedProvenance> {
    const [row] = await this.db
      .select({ provenance, rawFile: rawFiles })
      .from(provenance)
      .leftJoin(rawFiles, eq(provenance.rawFileId, rawFiles.id))
      .where(and(eq(provenance.tenantId, this.tenantId), eq(provenance.id, provenanceId)))
      .limit(1)

    if (!row) throw new Error(`provenance "${provenanceId}" not found`)

    return {
      source: row.provenance.source as 'raw_file' | 'manual',
      rawFile: row.rawFile
        ? {
            id: row.rawFile.id,
            kind: row.rawFile.kind,
            originalName: row.rawFile.originalName,
            mimeType: row.rawFile.mimeType,
            content: row.rawFile.content,
            url: row.rawFile.url,
            receivedAt: row.rawFile.receivedAt,
          }
        : undefined,
      locator: row.provenance.locator ?? undefined,
      enteredBy: row.provenance.enteredBy ?? undefined,
      enteredAt: row.provenance.enteredAt,
      note: row.provenance.note ?? undefined,
    }
  }
}
