import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  approveChange,
  bulkApproveChanges,
  bulkRejectChanges,
  getChangeHistory,
  getPriceReview,
  listChanges,
  listEntityTypeDefs,
  rejectChange,
  undoChange,
  type ChangeLabels,
  type ChangeRecordRow,
  type EntityFieldDef,
} from '../api/client.js'
import { localized, namesFirst } from './data/shared.js'
import { FirstPrices } from './FirstPrices.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { changeActor, changeReason, changeValue } from '../changes.js'
import { useLocale } from '../i18n/LocaleContext.js'
import type { TranslationKey } from '../i18n/translations.js'
// Rule 2: this is the same predicate the Writer itself enforces at the
// HTTP layer (writer/service.ts) — imported, not re-derived, so the UI
// can never disagree with the server about which changes are bulk-only.
// Imported from its own dependency-free module, not writer/service.ts
// itself, which would drag drizzle/pg into the browser bundle.
import { requiresIndividualConfirmation } from '../../../src/writer/individual-confirmation.js'

function formatDate(value: string): string {
  return new Date(value).toLocaleString()
}

// What the catalog calls each entity type and field, in the reader's
// language (item 3.39). Same query key as DataPage: one shared fetch.
function useChangeWords(labels: ChangeLabels) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const typesQuery = useQuery({
    queryKey: ['catalog-entity-types', tenantId],
    queryFn: () => listEntityTypeDefs(tenantId),
  })
  const typeOf = (key: string) => typesQuery.data?.find((entityType) => entityType.key === key)
  const typeName = (key: string) => localized(typeOf(key)?.name, locale) || key
  return { words: { labels, t, typeName }, typeOf, locale }
}

// In the catalog's own order; a key it does not know keeps its place at
// the end.
function patchSummary(record: ChangeRecordRow, fields: EntityFieldDef[]) {
  const known = namesFirst(fields).filter((field) => field.key in record.patch)
  const rest = Object.keys(record.patch).filter((key) => !known.some((field) => field.key === key))
  return [...known.map((field) => ({ key: field.key, field })), ...rest.map((key) => ({ key, field: undefined }))].map(({ key, field }) => ({
    key,
    field,
    oldValue: record.previousValues ? record.previousValues[key] : undefined,
    newValue: record.patch[key],
  }))
}

// Exported for item 3.14's Data detail pages — "every record links to
// its history" reuses this exact rendering rather than a second copy.
export function ChangeHistory({ entityTypeKey, rowId }: { entityTypeKey: string; rowId: string }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const historyQuery = useQuery({
    queryKey: ['pending-changes', 'history', tenantId, entityTypeKey, rowId],
    queryFn: () => getChangeHistory(tenantId, entityTypeKey, rowId),
  })
  const history = historyQuery.data?.changes ?? []
  const labels = historyQuery.data?.labels ?? {}

  return (
    <div className="pending-history">
      {history.length === 0 && <p>{t('pending.noHistory')}</p>}
      {history.length > 0 && (
        <ul>
          {history.map((event) => (
            <li key={event.id}>
              {formatDate(event.proposedAt)} — {t(`pending.operation.${event.operation}` as TranslationKey)} (
              {t(`pending.status.${event.status}` as TranslationKey)}) {event.decidedBy ? `· ${changeActor(event.decidedBy, { labels, t })}` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ChangeRow({
  record,
  labels,
  selected,
  onToggleSelect,
}: {
  record: ChangeRecordRow
  labels: ChangeLabels
  selected: boolean
  onToggleSelect: () => void
}) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const { words, typeOf, locale } = useChangeWords(labels)
  const typeName = words.typeName(record.entityTypeKey)
  const rowName = labels[record.rowId]
  const queryClient = useQueryClient()
  const [showHistory, setShowHistory] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['pending-changes'] })

  const approveMutation = useMutation({
    mutationFn: () => approveChange(tenantId, record.id),
    onSuccess: () => {
      setError(null)
      return invalidate()
    },
    onError: (e: Error) => setError(e.message),
  })
  const rejectMutation = useMutation({
    mutationFn: () => rejectChange(tenantId, record.id),
    onSuccess: () => {
      setError(null)
      return invalidate()
    },
    onError: (e: Error) => setError(e.message),
  })
  const undoMutation = useMutation({
    mutationFn: () => undoChange(tenantId, record.id),
    onSuccess: () => {
      setError(null)
      return invalidate()
    },
    onError: (e: Error) => setError(e.message),
  })

  const individualOnly = requiresIndividualConfirmation(record.entityTypeKey, record.patch)
  const busy = approveMutation.isPending || rejectMutation.isPending || undoMutation.isPending

  return (
    <>
      <tr>
        <td>
          {record.status === 'pending' && !individualOnly && (
            <input type="checkbox" checked={selected} onChange={onToggleSelect} aria-label={rowName ? `${typeName} ${rowName}` : typeName} />
          )}
        </td>
        <td>
          {typeName}
          <div className="pending-operation">{t(`pending.operation.${record.operation}` as TranslationKey)}</div>
          {individualOnly && record.status === 'pending' && (
            <div className="pending-individual-note">{t('pending.individualOnly')}</div>
          )}
        </td>
        <td>
          {rowName && <div className="pending-row-name">{rowName}</div>}
          <div className="pending-patch">
            {patchSummary(record, typeOf(record.entityTypeKey)?.fields ?? []).map(({ key, field, oldValue, newValue }) => (
              <div key={key}>
                <strong>{localized(field?.name, locale) || key}</strong>:{' '}
                {oldValue !== undefined && <span className="pending-patch-old">{changeValue(oldValue, field, words)}</span>}{' '}
                {oldValue !== undefined && '→ '}
                {changeValue(newValue, field, words)}
              </div>
            ))}
            {record.riskReasons && record.riskReasons.length > 0 && (
              <div className="pending-reason">{record.riskReasons.map((reason) => changeReason(reason, t)).join(' · ')}</div>
            )}
          </div>
        </td>
        <td>{changeActor(record.proposedBy, words)}</td>
        <td>{formatDate(record.proposedAt)}</td>
        <td>
          {record.status === 'pending' && (
            <>
              <button type="button" disabled={busy} onClick={() => approveMutation.mutate()}>
                {t('pending.approve')}
              </button>{' '}
              <button type="button" disabled={busy} onClick={() => rejectMutation.mutate()}>
                {t('pending.reject')}
              </button>
            </>
          )}
          {record.status === 'approved' && (
            <button type="button" disabled={busy} onClick={() => undoMutation.mutate()}>
              {t('pending.undo')}
            </button>
          )}{' '}
          <button type="button" onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? t('pending.hideHistory') : t('pending.history')}
          </button>
          {error && <div className="settings-error">{error}</div>}
        </td>
      </tr>
      {showHistory && (
        <tr>
          <td colSpan={6}>
            <ChangeHistory entityTypeKey={record.entityTypeKey} rowId={record.rowId} />
          </td>
        </tr>
      )}
    </>
  )
}

const STATUS_OPTIONS: ChangeRecordRow['status'][] = ['pending', 'approved', 'rejected', 'undone']

export function PendingPage() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<ChangeRecordRow['status']>('pending')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkError, setBulkError] = useState<string | null>(null)

  const changesQuery = useQuery({
    queryKey: ['pending-changes', tenantId, status],
    queryFn: () => listChanges(tenantId, status),
  })
  const reviewQuery = useQuery({
    queryKey: ['pending-changes', 'first-prices', tenantId],
    queryFn: () => getPriceReview(tenantId),
    enabled: status === 'pending',
  })
  const review = status === 'pending' ? reviewQuery.data : undefined
  // Shown once: in the price table, not again below it.
  const inReview = new Set(review?.rows.flatMap((row) => row.cells.map((cell) => cell.changeId)))
  const changes = (changesQuery.data?.changes ?? []).filter((record) => !inReview.has(record.id))

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['pending-changes'] })

  const bulkApproveMutation = useMutation({
    mutationFn: () => bulkApproveChanges(tenantId, [...selected]),
    onSuccess: async (results) => {
      const failures = results.filter((r) => r.status === 'error')
      setBulkError(failures.length > 0 ? failures.map((f) => f.error).join('; ') : null)
      setSelected(new Set())
      await invalidate()
    },
  })
  const bulkRejectMutation = useMutation({
    mutationFn: () => bulkRejectChanges(tenantId, [...selected]),
    onSuccess: async (results) => {
      const failures = results.filter((r) => r.status === 'error')
      setBulkError(failures.length > 0 ? failures.map((f) => f.error).join('; ') : null)
      setSelected(new Set())
      await invalidate()
    },
  })

  return (
    <section className="settings-section">
      <h1>{t('pending.title')}</h1>

      <div className="pending-toolbar">
        <label>
          {t('pending.filter.status')}{' '}
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as ChangeRecordRow['status'])
              setSelected(new Set())
            }}
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {t(`pending.status.${s}` as TranslationKey)}
              </option>
            ))}
          </select>
        </label>

        {status === 'pending' && selected.size > 0 && (
          <>
            <button type="button" disabled={bulkApproveMutation.isPending} onClick={() => bulkApproveMutation.mutate()}>
              {t('pending.approveSelected')} ({selected.size})
            </button>
            <button type="button" disabled={bulkRejectMutation.isPending} onClick={() => bulkRejectMutation.mutate()}>
              {t('pending.rejectSelected')} ({selected.size})
            </button>
          </>
        )}
      </div>

      {bulkError && <div className="settings-error">{bulkError}</div>}

      {review && review.rows.length > 0 && <FirstPrices review={review} />}

      {changes.length === 0 && inReview.size === 0 && <p>{t('pending.empty')}</p>}

      {changes.length > 0 && (
        <table className="settings-table">
          <thead>
            <tr>
              <th />
              <th>{t('pending.column.entity')}</th>
              <th>{t('pending.column.change')}</th>
              <th>{t('pending.column.proposedBy')}</th>
              <th>{t('pending.column.proposedAt')}</th>
              <th>{t('pending.column.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((record) => (
              <ChangeRow
                key={record.id}
                record={record}
                labels={changesQuery.data?.labels ?? {}}
                selected={selected.has(record.id)}
                onToggleSelect={() => toggleSelect(record.id)}
              />
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
