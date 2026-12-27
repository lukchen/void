import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { approveFirstPrices, bulkRejectChanges, type BulkDecisionResult, type PriceReview } from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { SourceCell } from './data/shared.js'

// Item 3.33: first prices, seen side by side and approved in one step.
// Anything with a warning starts unticked, so approving it is a choice.
export function FirstPrices({ review }: { review: PriceReview }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  // Only what the owner changed, so prices that arrive while the page is
  // open get the same starting state.
  const [ticked, setTicked] = useState<Map<string, boolean>>(new Map())
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cells = review.rows.flatMap((row) => row.cells)
  const isTicked = (cell: (typeof cells)[number]) => ticked.get(cell.changeId) ?? cell.warnings.length === 0
  const chosen = cells.filter(isTicked)
  const chosenWithWarnings = chosen.filter((cell) => cell.warnings.length > 0).length

  const finish = async (results: BulkDecisionResult[]) => {
    const failures = results.filter((r) => r.status === 'error')
    setError(failures.length > 0 ? [...new Set(failures.map((f) => f.error))].join('; ') : null)
    setConfirming(false)
    await queryClient.invalidateQueries({ queryKey: ['pending-changes'] })
  }
  const approveMutation = useMutation({
    mutationFn: () => approveFirstPrices(tenantId, chosen.map((cell) => cell.changeId)),
    onSuccess: finish,
    onError: (e: Error) => setError(e.message),
  })
  const rejectMutation = useMutation({
    mutationFn: () => bulkRejectChanges(tenantId, chosen.map((cell) => cell.changeId)),
    onSuccess: finish,
    onError: (e: Error) => setError(e.message),
  })
  const busy = approveMutation.isPending || rejectMutation.isPending

  return (
    <section className="first-prices">
      <h2>
        {t('prices.title')} ({cells.length})
      </h2>
      <p>{t('prices.intro')}</p>
      {error && <div className="settings-error">{error}</div>}
      <div className="data-table-wrap">
        <table className="settings-table">
          <thead>
            <tr>
              <th>{t('prices.dish')}</th>
              <th>{t('prices.cost')}</th>
              <th>{t('prices.current')}</th>
              {review.columns.map((column) => (
                <th key={column.key}>
                  {column.channel ?? t('prices.ownPrice')}
                  {column.store && <div>{column.store}</div>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {review.rows.map((row) => (
              <tr key={row.dishId}>
                <td>{row.dish}</td>
                <td>{row.cost === null ? t('prices.costUnknown') : displayMoney(row.cost)}</td>
                <td>{row.currentPrices.map(displayMoney).join(', ')}</td>
                {review.columns.map((column) => (
                  <td key={column.key}>
                    {row.cells
                      .filter((cell) => cell.columnKey === column.key)
                      .map((cell) => (
                        <div key={cell.changeId} className={cell.warnings.length > 0 ? 'price-warning' : undefined}>
                          <label>
                            <input
                              type="checkbox"
                              checked={isTicked(cell)}
                              disabled={busy || confirming}
                              onChange={(e) => setTicked(new Map(ticked).set(cell.changeId, e.target.checked))}
                            />{' '}
                            {cell.price}
                          </label>
                          {cell.warnings.map((warning) => (
                            <div key={warning}>{t(`prices.warning.${warning}`)}</div>
                          ))}
                          <div>
                            <SourceCell provenanceId={cell.provenanceId} />
                          </div>
                        </div>
                      ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {confirming ? (
        <div className="first-prices-confirm" role="alertdialog" aria-label={t('prices.confirmTitle')}>
          <p>
            {t('prices.confirmTitle')}: {chosen.length}
            {chosenWithWarnings > 0 && ` (${t('prices.confirmWarnings')}: ${chosenWithWarnings})`}
          </p>
          <button type="button" disabled={busy} onClick={() => approveMutation.mutate()}>
            {t('prices.confirm')}
          </button>{' '}
          <button type="button" disabled={busy} onClick={() => setConfirming(false)}>
            {t('prices.cancel')}
          </button>
        </div>
      ) : (
        <div className="pending-toolbar">
          <button type="button" disabled={busy || chosen.length === 0} onClick={() => setConfirming(true)}>
            {t('pending.approveSelected')} ({chosen.length})
          </button>
          <button type="button" disabled={busy || chosen.length === 0} onClick={() => rejectMutation.mutate()}>
            {t('pending.rejectSelected')} ({chosen.length})
          </button>
        </div>
      )}
    </section>
  )
}

// Two decimals for reading; the exact value is untouched (rule 1 — text
// in, text out, no float arithmetic).
function displayMoney(value: string): string {
  const [whole, fraction = ''] = value.split('.')
  if (fraction.length <= 2) return `${whole}.${fraction.padEnd(2, '0')}`
  const roundedUp = fraction[2]! >= '5'
  const cents = BigInt(whole! + fraction.slice(0, 2)) + (roundedUp ? 1n : 0n)
  const digits = cents.toString().padStart(3, '0')
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`
}
