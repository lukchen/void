import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import {
  DuplicateUploadError,
  fetchImportFileContent,
  getImportFileDetail,
  getImportFiles,
  retryImportRow,
  uploadImportFile,
  type DuplicateRawFile,
  type FileImportStatus,
  type ImportFileRow,
  type ImportFileSummary,
} from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import type { TranslationKey } from '../i18n/translations.js'
import { useRouter } from '../router/Router.js'

function formatDate(value: string): string {
  return new Date(value).toLocaleString()
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

// A guess, not a catalog enum (rule 3: `kind` on raw_file is a plain
// string field, no fixed list) — just something more useful than a
// constant on every upload from this page.
function guessKind(mimeType: string): string {
  if (mimeType.startsWith('image/')) return 'photo'
  if (mimeType === 'application/pdf') return 'document'
  return 'spreadsheet'
}

const UPLOAD_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function StatusBadge({ status }: { status: FileImportStatus }) {
  const { t } = useLocale()
  return <span className={`import-status import-status-${status}`}>{t(`import.status.${status}` as TranslationKey)}</span>
}

interface PendingUpload {
  originalName: string
  mimeType: string
  kind: string
  content: string
  duplicate: DuplicateRawFile
}

// Item 3.21: "drop several files at once" — files queue up and upload
// one at a time (a duplicate pauses the queue for that one file's
// confirm/skip choice, same as before; everything else keeps going).
function UploadControl() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const queueRef = useRef<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingUpload | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [completedCount, setCompletedCount] = useState(0)
  const [copied, setCopied] = useState(false)

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['import'] })

  const uploadMutation = useMutation({
    mutationFn: (input: { originalName: string; mimeType: string; kind: string; content: string; force?: boolean }) =>
      uploadImportFile(tenantId, input),
    onSuccess: async () => {
      setError(null)
      setPending(null)
      setCompletedCount((c) => c + 1)
      await invalidate()
    },
  })

  const processNext = async () => {
    const file = queueRef.current.shift()
    if (!file) return
    setError(null)
    const content = await fileToBase64(file)
    const input = { originalName: file.name, mimeType: file.type, kind: guessKind(file.type), content }
    try {
      await uploadMutation.mutateAsync(input)
      await processNext()
    } catch (e) {
      if (e instanceof DuplicateUploadError) setPending({ ...input, duplicate: e.duplicate })
      else {
        setError((e as Error).message)
        await processNext()
      }
    }
  }

  const enqueueFiles = (files: FileList | File[]) => {
    const list = Array.from(files)
    if (list.length === 0) return
    const wasIdle = queueRef.current.length === 0 && !pending && !uploadMutation.isPending
    if (wasIdle) setCompletedCount(0)
    queueRef.current.push(...list)
    if (wasIdle) void processNext()
  }

  const resumeAfterDuplicate = () => void processNext()

  const say = completedCount === 1 ? t('import.sayToAi.one') : t('import.sayToAi.many').replace('{count}', String(completedCount))

  return (
    <div
      className={`import-upload${dragActive ? ' import-upload-drag-active' : ''}`}
      onDragOver={(e: DragEvent) => {
        e.preventDefault()
        setDragActive(true)
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e: DragEvent) => {
        e.preventDefault()
        setDragActive(false)
        if (e.dataTransfer.files.length > 0) enqueueFiles(e.dataTransfer.files)
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={UPLOAD_ACCEPT}
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          // Copy out of the live FileList before clearing the input —
          // resetting `.value` empties that same FileList object too,
          // not just the input, so reading it after would see 0 files.
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length > 0) enqueueFiles(files)
        }}
      />
      <button type="button" disabled={uploadMutation.isPending} onClick={() => inputRef.current?.click()}>
        {uploadMutation.isPending ? t('import.uploading') : t('import.upload')}
      </button>
      <p className="import-upload-hint">{dragActive ? t('import.dropActive') : t('import.dropHint')}</p>
      <p className="import-upload-hint">{t('import.uploadHint')}</p>
      {error && <div className="settings-error">{error}</div>}

      {pending && (
        <div className="import-duplicate">
          <h3>{t('import.duplicate.title')}</h3>
          <p>{t('import.duplicate.body')}</p>
          <p>
            {pending.duplicate.originalName} — {formatDate(pending.duplicate.receivedAt)}
          </p>
          <button
            type="button"
            onClick={() => uploadMutation.mutateAsync({ ...pending, force: true }).then(resumeAfterDuplicate)}
          >
            {t('import.duplicate.confirm')}
          </button>{' '}
          <button
            type="button"
            onClick={() => {
              setPending(null)
              resumeAfterDuplicate()
            }}
          >
            {t('import.duplicate.cancel')}
          </button>
        </div>
      )}

      {completedCount > 0 && !pending && !uploadMutation.isPending && (
        <div className="import-say-to-ai">
          <h3>{t('import.sayToAi.title')}</h3>
          <div className="import-say-to-ai-sentence">
            <code>{say}</code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(say)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 2000)
                } catch {
                  // Clipboard permission can be denied by the browser;
                  // the sentence is still right there to select by hand.
                }
              }}
            >
              {copied ? t('import.sayToAi.copied') : t('import.sayToAi.copy')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function FileList({ files, onSelect }: { files: ImportFileSummary[]; onSelect: (id: string) => void }) {
  const { t } = useLocale()
  if (files.length === 0) return <p>{t('import.empty')}</p>
  return (
    <table className="settings-table">
      <thead>
        <tr>
          <th>{t('import.column.file')}</th>
          <th>{t('import.column.received')}</th>
          <th>{t('import.column.status')}</th>
          <th>{t('import.column.rows')}</th>
        </tr>
      </thead>
      <tbody>
        {files.map((file) => (
          <tr key={file.id} onClick={() => onSelect(file.id)} style={{ cursor: 'pointer' }}>
            <td>{file.originalName}</td>
            <td>{formatDate(file.receivedAt)}</td>
            <td>
              <StatusBadge status={file.status} />
            </td>
            <td>
              {file.totalRows > 0
                ? `${file.totalRows - file.pendingCount - file.failedCount}/${file.totalRows}`
                : '—'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function OriginalFilePreview({ fileId, mimeType }: { fileId: string; mimeType: string }) {
  const { tenantId } = useBusinessStore()
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    let objectUrl: string | null = null
    void fetchImportFileContent(tenantId, fileId).then(({ blob }) => {
      objectUrl = URL.createObjectURL(blob)
      setUrl(objectUrl)
    })
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [tenantId, fileId])

  if (!url) return null
  if (mimeType.startsWith('image/')) return <img src={url} alt="" className="import-preview-image" />
  if (mimeType === 'application/pdf') return <iframe src={url} title="file" className="import-preview-pdf" />
  return (
    <a href={url} download>
      {url}
    </a>
  )
}

function RecordRow({ row, fileId }: { row: ImportFileRow; fileId: string }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const { setParams, navigate } = useRouter()
  const queryClient = useQueryClient()

  const retryMutation = useMutation({
    mutationFn: () => retryImportRow(tenantId, fileId, row.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['import'] }),
  })

  const openRecord = () => {
    if (!row.rowId) return
    setParams((p) => {
      p.set('type', row.entityTypeKey)
      p.set('id', row.rowId as string)
    })
    navigate('data')
  }

  return (
    <tr>
      <td>{row.rowIndex + 1}</td>
      <td>
        {row.entityTypeKey}
        <div className="pending-operation">{t(`pending.operation.${row.operation}` as TranslationKey)}</div>
      </td>
      <td>{t(`import.outcome.${row.outcome}` as TranslationKey)}</td>
      <td>
        {row.outcome === 'failed' && row.error}
        {row.outcome === 'entered' && row.rowId && (
          <button type="button" onClick={openRecord}>
            {row.entityTypeKey}
          </button>
        )}
      </td>
      <td>
        {row.outcome === 'failed' && (
          <button type="button" disabled={retryMutation.isPending} onClick={() => retryMutation.mutate()}>
            {retryMutation.isPending ? t('import.detail.retrying') : t('import.detail.retry')}
          </button>
        )}
      </td>
    </tr>
  )
}

function FileDetail({ fileId, onBack }: { fileId: string; onBack: () => void }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const detailQuery = useQuery({
    queryKey: ['import', 'detail', tenantId, fileId],
    queryFn: () => getImportFileDetail(tenantId, fileId),
  })
  const detail = detailQuery.data
  if (!detail) return null

  return (
    <section className="data-detail">
      <button type="button" className="data-back" onClick={onBack}>
        ← {t('import.back')}
      </button>
      <h2>{detail.file.originalName}</h2>
      <p>
        {formatDate(detail.file.receivedAt)} — <StatusBadge status={detail.file.status} />
      </p>

      <h3>{t('import.detail.original')}</h3>
      {detail.file.url ? (
        <a href={detail.file.url} target="_blank" rel="noreferrer">
          {detail.file.originalName}
        </a>
      ) : (
        <OriginalFilePreview fileId={detail.file.id} mimeType={detail.file.mimeType} />
      )}

      <h3>{t('import.detail.records')}</h3>
      {detail.rows.length === 0 ? (
        <p>{t('import.detail.noRecords')}</p>
      ) : (
        <table className="settings-table">
          <thead>
            <tr>
              <th>{t('import.detail.row.index')}</th>
              <th>{t('import.detail.row.type')}</th>
              <th>{t('import.detail.row.outcome')}</th>
              <th>{t('import.detail.row.error')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {detail.rows.map((row) => (
              <RecordRow key={row.id} row={row} fileId={fileId} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

// Item 3.16: upload an invoice photo (or any other file), the AI finds
// it through list_files_to_import/read_raw_file and enters its lines via
// batch_create, and this page moves live from "waiting" to "done" (3.12's
// notify pipeline, wired in useLiveUpdates.ts's raw_file entry) — no
// polling of its own.
export function ImportPage() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const { params, setParams } = useRouter()

  const filesQuery = useQuery({
    queryKey: ['import', 'files', tenantId],
    queryFn: () => getImportFiles(tenantId),
  })
  const files = filesQuery.data ?? []

  const fileId = params.get('file')

  if (fileId) {
    return <FileDetail fileId={fileId} onBack={() => setParams((p) => p.delete('file'))} />
  }

  return (
    <section className="data-page">
      <h1>{t('import.title')}</h1>
      <UploadControl />
      <FileList files={files} onSelect={(id) => setParams((p) => p.set('file', id))} />
    </section>
  )
}
