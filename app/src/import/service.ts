import { and, desc, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { changeRecords, importRunRows, importRuns, rawFiles } from '../db/schema.js'
import { idColumn, resolveTable, tenantIdColumn } from '../writer/registry.js'

type Database = NodePgDatabase<Record<string, unknown>>

// Item 3.16's four file states. "waiting" = no batch_create call has ever
// referenced this raw_file. Past that, each row batch_create attempted is
// resolved to a live outcome (below) rather than trusting the snapshot
// batch_create took at the time — a 'pending' row approved or rejected
// since then through the existing Pending queue (3.13) should be counted
// as entered/failed now, not forever frozen as "pending". "has_errors"
// wins over "partly_entered" whenever both are true for the same file.
export type FileImportStatus = 'waiting' | 'partly_entered' | 'done' | 'has_errors'
type RowOutcome = 'entered' | 'pending' | 'failed'

export interface ImportFileSummary {
  id: string
  originalName: string
  mimeType: string
  kind: string
  url: string | null
  receivedAt: string
  status: FileImportStatus
  totalRows: number
  pendingCount: number
  failedCount: number
}

interface RunRow {
  rawFileId: string
  status: string
  rowId: string | null
  changeRecordId: string | null
}

async function resolveLiveOutcomes(db: Database, tenantId: string, rows: RunRow[]): Promise<RowOutcome[]> {
  // An update waits as one particular change; a create is the only one its
  // row has.
  const pendingRowIds = rows.filter((r) => r.status === 'pending' && r.rowId && !r.changeRecordId).map((r) => r.rowId as string)
  const pendingChangeIds = rows.filter((r) => r.status === 'pending' && r.changeRecordId).map((r) => r.changeRecordId as string)
  const liveStatusByChangeId = new Map<string, string>()
  if (pendingChangeIds.length > 0) {
    const live = await db
      .select({ id: changeRecords.id, status: changeRecords.status })
      .from(changeRecords)
      .where(and(eq(changeRecords.tenantId, tenantId), inArray(changeRecords.id, pendingChangeIds)))
    for (const row of live) liveStatusByChangeId.set(row.id, row.status)
  }
  const liveStatusByRowId = new Map<string, string>()
  if (pendingRowIds.length > 0) {
    const live = await db
      .select({ rowId: changeRecords.rowId, status: changeRecords.status })
      .from(changeRecords)
      .where(
        and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.operation, 'create'), inArray(changeRecords.rowId, pendingRowIds)),
      )
    for (const row of live) liveStatusByRowId.set(row.rowId, row.status)
  }
  return rows.map((row) => {
    if (row.status === 'error') return 'failed'
    if (row.status === 'approved') return 'entered'
    // 'pending' at snapshot time — read what actually happened since.
    const live = row.changeRecordId ? liveStatusByChangeId.get(row.changeRecordId) : row.rowId ? liveStatusByRowId.get(row.rowId) : undefined
    if (live === 'approved') return 'entered'
    if (live === 'rejected' || live === 'undone') return 'failed'
    return 'pending'
  })
}

function statusFromOutcomes(outcomes: RowOutcome[]): FileImportStatus {
  if (outcomes.length === 0) return 'waiting'
  if (outcomes.some((o) => o === 'failed')) return 'has_errors'
  if (outcomes.some((o) => o === 'pending')) return 'partly_entered'
  return 'done'
}

export async function getImportFiles(db: Database, tenantId: string): Promise<ImportFileSummary[]> {
  const files = await db
    .select({
      id: rawFiles.id,
      originalName: rawFiles.originalName,
      mimeType: rawFiles.mimeType,
      kind: rawFiles.kind,
      url: rawFiles.url,
      receivedAt: rawFiles.receivedAt,
    })
    .from(rawFiles)
    .where(eq(rawFiles.tenantId, tenantId))
    .orderBy(desc(rawFiles.receivedAt))

  const runRows = await db
    .select({ rawFileId: importRuns.rawFileId, status: importRunRows.status, rowId: importRunRows.rowId, changeRecordId: importRunRows.changeRecordId })
    .from(importRunRows)
    .innerJoin(importRuns, eq(importRunRows.importRunId, importRuns.id))
    .where(eq(importRunRows.tenantId, tenantId))

  const outcomes = await resolveLiveOutcomes(db, tenantId, runRows)
  const byFile = new Map<string, RowOutcome[]>()
  runRows.forEach((row, i) => {
    const list = byFile.get(row.rawFileId) ?? []
    list.push(outcomes[i] as RowOutcome)
    byFile.set(row.rawFileId, list)
  })

  return files.map((file) => {
    const fileOutcomes = byFile.get(file.id) ?? []
    return {
      ...file,
      receivedAt: file.receivedAt as unknown as string,
      status: statusFromOutcomes(fileOutcomes),
      totalRows: fileOutcomes.length,
      pendingCount: fileOutcomes.filter((o) => o === 'pending').length,
      failedCount: fileOutcomes.filter((o) => o === 'failed').length,
    }
  })
}

export interface ImportFileRow {
  id: string
  importRunId: string
  entityTypeKey: string
  operation: string
  rowIndex: number
  outcome: RowOutcome
  rowId: string | null
  error: string | null
  rowData: unknown
  createdRow: Record<string, unknown> | null
}

export interface ImportFileDetail {
  file: { id: string; originalName: string; mimeType: string; kind: string; url: string | null; receivedAt: string; status: FileImportStatus }
  rows: ImportFileRow[]
}

export async function getImportFileDetail(db: Database, tenantId: string, rawFileId: string): Promise<ImportFileDetail | null> {
  const [file] = await db
    .select({
      id: rawFiles.id,
      originalName: rawFiles.originalName,
      mimeType: rawFiles.mimeType,
      kind: rawFiles.kind,
      url: rawFiles.url,
      receivedAt: rawFiles.receivedAt,
    })
    .from(rawFiles)
    .where(and(eq(rawFiles.tenantId, tenantId), eq(rawFiles.id, rawFileId)))
    .limit(1)
  if (!file) return null

  const runRows = await db
    .select({
      id: importRunRows.id,
      importRunId: importRunRows.importRunId,
      entityTypeKey: importRuns.entityTypeKey,
      rowIndex: importRunRows.rowIndex,
      status: importRunRows.status,
      rowId: importRunRows.rowId,
      changeRecordId: importRunRows.changeRecordId,
      operation: importRuns.operation,
      error: importRunRows.error,
      rowData: importRunRows.rowData,
      rawFileId: importRuns.rawFileId,
    })
    .from(importRunRows)
    .innerJoin(importRuns, eq(importRunRows.importRunId, importRuns.id))
    .where(and(eq(importRunRows.tenantId, tenantId), eq(importRuns.rawFileId, rawFileId)))
    .orderBy(importRunRows.rowIndex)

  const outcomes = await resolveLiveOutcomes(
    db,
    tenantId,
    runRows.map((r) => ({ rawFileId: r.rawFileId, status: r.status, rowId: r.rowId, changeRecordId: r.changeRecordId })),
  )

  // "Open a file to see the original next to the records created from
  // it" — resolve each successfully-created row's *current* data through
  // the same generic per-entity-type table lookup the `read_<entity>`
  // tool uses (writer/registry.ts), not a one-off query per entity type.
  const rows: ImportFileRow[] = []
  for (let i = 0; i < runRows.length; i++) {
    const row = runRows[i]!
    const outcome = outcomes[i]!
    let createdRow: Record<string, unknown> | null = null
    if (outcome === 'entered' && row.rowId) {
      const table = resolveTable(row.entityTypeKey)
      const [found] = await db
        .select()
        .from(table)
        .where(and(eq(tenantIdColumn(table), tenantId), eq(idColumn(table), row.rowId)))
        .limit(1)
      createdRow = (found as Record<string, unknown>) ?? null
    }
    rows.push({
      id: row.id,
      importRunId: row.importRunId,
      entityTypeKey: row.entityTypeKey,
      operation: row.operation,
      rowIndex: row.rowIndex,
      outcome,
      rowId: row.rowId,
      error: row.error,
      rowData: row.rowData,
      createdRow,
    })
  }

  return {
    file: { ...file, receivedAt: file.receivedAt as unknown as string, status: statusFromOutcomes(outcomes) },
    rows,
  }
}

export interface DuplicateRawFile {
  id: string
  originalName: string
  receivedAt: string
}

export async function findDuplicateRawFile(db: Database, tenantId: string, contentHash: string): Promise<DuplicateRawFile | null> {
  const [row] = await db
    .select({ id: rawFiles.id, originalName: rawFiles.originalName, receivedAt: rawFiles.receivedAt })
    .from(rawFiles)
    .where(and(eq(rawFiles.tenantId, tenantId), eq(rawFiles.contentHash, contentHash)))
    .limit(1)
  return row ? { ...row, receivedAt: row.receivedAt as unknown as string } : null
}

// A UI-upload guardrail, not a kernel rule — rule 4 says raw files
// "accept anything"; the AI's own `create_raw_file` tool call stays
// unrestricted. This only applies to files coming in through the Import
// page's own upload action (src/index.ts's `POST /import/upload`).
export const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

export class UploadValidationError extends Error {}

export function validateUpload(mimeType: string, byteLength: number): void {
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(mimeType)) throw new UploadValidationError(`unsupported file type "${mimeType}"`)
  if (byteLength > MAX_UPLOAD_BYTES) {
    throw new UploadValidationError(`file is too large (max ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB)`)
  }
}
