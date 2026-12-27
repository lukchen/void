import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { approveFirstPrices, bulkRejectChanges, getPriceReview, reviseChange, type Decision, type PriceReview, type PriceReviewCell, type PriceReviewRow } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { decisionTitle, fill, list, money, numberProblem, sentences, shortName, twoDecimals } from '../../decisions.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { ChangeAbout, Dialog, useCurrency, useTypes, type Decide } from './shared.js'

export const priceReviewQuery = (tenantId: string) => ({ queryKey: ['pending-changes', 'first-prices', tenantId], queryFn: () => getPriceReview(tenantId) })

const ODD_SHOWN = 5

// Item 3.33, as item 3.42 shows it: first prices side by side, the rule
// they follow first, and what departs from it marked.
export function FirstPricesPage({ decision, labels, canDecide, done }: { decision: Decision; labels: Record<string, string>; canDecide: boolean } & Decide) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const { typeName } = useTypes()
  const queryClient = useQueryClient()
  const symbol = useCurrency()
  // Only what the owner changed, so prices that arrive while the page is
  // open get the same starting state: a warning leaves one out.
  const [chosen, setChosen] = useState<Map<string, boolean>>(new Map())
  const [open, setOpen] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cellsOf = (review: PriceReview) => review.rows.flatMap((row) => row.cells)
  const isIn = (cell: PriceReviewCell) => chosen.get(cell.changeId) ?? cell.warnings.length === 0
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['pending-changes'] })

  const approve = useMutation({
    mutationFn: (ids: string[]) => approveFirstPrices(tenantId, ids),
    onSuccess: async (results) => {
      const ids = results.filter((result) => result.status === 'ok').map((result) => result.id)
      done(fill(t('ok.done'), { n: ids.length }), ids, results.flatMap((result) => (result.status === 'error' ? [result.error ?? ''] : [])))
      await refresh()
    },
    onError: (e: Error) => {
      setConfirming(false)
      setError(e.message)
    },
  })
  // Each price confirmed is announced; the table is not read again for
  // every one of them.
  const query = useQuery({ ...priceReviewQuery(tenantId), enabled: !approve.isPending })
  const refuse = useMutation({
    mutationFn: (id: string) => bulkRejectChanges(tenantId, [id]),
    onSuccess: async (results, id) => {
      setOpen(null)
      done(t('ok.refused'), results[0]?.status === 'ok' ? [id] : [])
      await refresh()
    },
    onError: (e: Error) => setError(e.message),
  })

  const review = query.data
  if (!review) return <section className="ok-card ok-c12">{query.isError ? t('ok.loadFailed') : t('common.loading')}</section>

  const cells = cellsOf(review)
  const included = cells.filter(isIn)
  const leftOut = cells.length - included.length
  const dishRows = review.rows.filter((row) => row.kind === 'dish')
  const optionRows = review.rows.filter((row) => row.kind === 'option')
  // A dish's own first price has a column of its own already.
  const columns = review.columns.filter((column) => column.key !== '|' && dishRows.some((row) => row.cells.some((cell) => cell.columnKey === column.key)))
  const columnName = (key: string) => {
    const column = review.columns.find((candidate) => candidate.key === key)
    return [column?.channel ? shortName(column.channel, locale) : t('ok.own'), column?.store].filter(Boolean).join(' · ')
  }
  const opened = review.rows.flatMap((row) => row.cells.map((cell) => ({ row, cell }))).find(({ cell }) => cell.changeId === open)

  const price = (cell: PriceReviewCell, odd: boolean) => (
    <button
      key={cell.changeId}
      type="button"
      className={`ok-price${odd || cell.warnings.length > 0 ? ' ok-price-odd' : ''}${isIn(cell) ? '' : ' ok-price-off'}`}
      title={isIn(cell) ? undefined : t('ok.leftOut')}
      onClick={() => setOpen(cell.changeId)}
    >
      {money(cell.price, symbol)}
    </button>
  )

  const sections = [...new Set(dishRows.map((row) => row.category))]
    .sort((a, b) => Number(a !== null) - Number(b !== null))
    .map((category) => ({ category, rows: dishRows.filter((row) => row.category === category).sort((a, b) => Number(b.ownPrice ?? 0) - Number(a.ownPrice ?? 0)) }))

  return (
    <>
      {dishRows.length > 0 && (
        <section className={`ok-card ${optionRows.length > 0 || columns.length > 0 ? 'ok-c8' : 'ok-c12'}`}>
          <h1>{decisionTitle(decision, { t, typeName })}</h1>
          <p className="ok-sub">
            {sentences([decision.sources.length > 0 && fill(t('ok.fromFiles'), { files: list(decision.sources, locale) }), t('ok.prices.press')], locale)}
          </p>
          <table className="ok-prices">
            <thead>
              <tr>
                <th>{t('ok.dish')}</th>
                <th className="ok-n">{t('ok.own')}</th>
                {columns.map((column) => (
                  <th key={column.key} className="ok-n">
                    {columnName(column.key)}
                  </th>
                ))}
              </tr>
            </thead>
            {sections.map(({ category, rows }) => (
              <tbody key={category ?? ''}>
                {sections.length > 1 && (
                  <tr className="ok-group">
                    <td colSpan={2 + columns.length}>{category === null ? t('ok.noCategory') : shortName(category, locale)}</td>
                  </tr>
                )}
                {rows.map((row) => {
                  const own = row.cells.filter((cell) => cell.columnKey === '|')
                  return (
                    <tr key={row.id}>
                      <td>{shortName(row.name, locale)}</td>
                      <td className="ok-n">{own.length > 0 ? own.map((cell) => price(cell, false)) : row.ownPrice !== null ? money(row.ownPrice, symbol) : <span className="ok-mute">{t('ok.none')}</span>}</td>
                      {columns.map((column) => {
                        const here = row.cells.filter((cell) => cell.columnKey === column.key)
                        const odd = row.odd.some((entry) => entry.columnKey === column.key)
                        return (
                          <td key={column.key} className="ok-n">
                            {here.length > 0 ? here.map((cell) => price(cell, odd)) : <span className="ok-mute">{odd ? t('ok.none') : t('ok.already')}</span>}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            ))}
          </table>
        </section>
      )}

      <div className={`ok-side ${dishRows.length > 0 ? 'ok-c4' : 'ok-c12'}`}>
        {(dishRows.length > 0 || cells.some((cell) => cell.warnings.length > 0)) && (
          <section className="ok-card ok-first">
            <h2>{t('ok.lookFirst')}</h2>
            <LookFirst review={review} columnName={columnName} symbol={symbol} />
          </section>
        )}
        {optionRows.length > 0 && (
          <section className="ok-card ok-last">
            {dishRows.length > 0 ? <h2>{t('ok.options')}</h2> : <h1>{decisionTitle(decision, { t, typeName })}</h1>}
            <p className="ok-sub">{t('ok.options.sub')}</p>
            <ul className="ok-rows">
              {optionGroups(optionRows, locale).map(([group, rows]) => (
                <li key={group}>
                  <div>
                    {group}
                    <small className="ok-options">
                      {rows.map(({ name, row }) => (
                        <span key={row.id}>
                          {name}{' '}
                          {row.cells.map((cell) => {
                            const where = cell.columnKey === '|' ? '' : ` (${columnName(cell.columnKey)})`
                            const free = /^0(\.0+)?$/.test(cell.price)
                            return (
                              <button
                                key={cell.changeId}
                                type="button"
                                className={`ok-price${cell.warnings.length > 0 ? ' ok-price-odd' : ''}${isIn(cell) ? '' : ' ok-price-off'}`}
                                onClick={() => setOpen(cell.changeId)}
                              >
                                {free ? t('ok.free') : `+${money(cell.price, symbol)}`}
                                {where}
                              </button>
                            )
                          })}
                        </span>
                      ))}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {canDecide && (
        <div className="ok-bar">
          <button type="button" className="ok-btn" disabled={included.length === 0 || approve.isPending} onClick={() => setConfirming(true)}>
            {fill(t(leftOut > 0 ? 'ok.confirmRest' : 'ok.confirmN'), { n: included.length })}
          </button>
          <span className="ok-mute">{leftOut > 0 ? fill(t('ok.leftOutN'), { n: leftOut }) : t('ok.prices.effect')}</span>
          {error && <span className="settings-error">{error}</span>}
        </div>
      )}

      {confirming && (
        <Dialog title={fill(t('ok.prices.ask'), { n: included.length })} onClose={() => setConfirming(false)}>
          <p>
            {sentences([t('ok.prices.askEffect'), t('ok.canUndo')], locale)}
          </p>
          <button type="button" className="ok-btn" disabled={approve.isPending} onClick={() => approve.mutate(included.map((cell) => cell.changeId))}>
            {approve.isPending ? t('ok.saving') : fill(t('ok.confirmN'), { n: included.length })}
          </button>{' '}
          <button type="button" className="ok-btn2" disabled={approve.isPending} onClick={() => setConfirming(false)}>
            {t('ok.lookAgain')}
          </button>
        </Dialog>
      )}

      {opened && (
        <PriceDialog
          key={opened.cell.changeId}
          row={opened.row}
          cell={opened.cell}
          place={columnName(opened.cell.columnKey)}
          symbol={symbol}
          labels={labels}
          included={isIn(opened.cell)}
          canDecide={canDecide}
          onClose={() => setOpen(null)}
          onToggle={() => {
            setChosen(new Map(chosen).set(opened.cell.changeId, !isIn(opened.cell)))
            setOpen(null)
          }}
          onRefuse={() => refuse.mutate(opened.cell.changeId)}
        />
      )}
    </>
  )
}

// "加料 · 加牛肉" and "加料 · 加面" under one heading.
function optionGroups(rows: PriceReviewRow[], locale: 'zh' | 'en'): Array<[string, Array<{ name: string; row: PriceReviewRow }>]> {
  const groups = new Map<string, Array<{ name: string; row: PriceReviewRow }>>()
  for (const row of rows) {
    const [group = '', ...rest] = shortName(row.name, locale).split(' · ')
    groups.set(group, [...(groups.get(group) ?? []), { name: rest.join(' · '), row }])
  }
  return [...groups]
}

function LookFirst({ review, columnName, symbol }: { review: PriceReview; columnName: (key: string) => string; symbol: string }) {
  const { t, locale } = useLocale()
  const differs = (difference: string) =>
    /^-?0(\.0+)?$/.test(difference)
      ? t('ok.same')
      : fill(t(difference.startsWith('-') ? 'ok.cheaper' : 'ok.dearer'), { amount: money(difference.replace('-', ''), symbol).replace(/\.00$/, '') })
  const byDifference = <T,>(items: T[], keyOf: (item: T) => string | null): Array<[string | null, T[]]> => {
    const groups = new Map<string | null, T[]>()
    for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item])
    return [...groups]
  }
  const usual = byDifference(review.columns.filter((column) => column.usualDifference !== null), (column) => column.usualDifference)
  const odd = review.rows.filter((row) => row.odd.length > 0)
  const flagged = review.rows.flatMap((row) => row.cells.filter((cell) => cell.warnings.length > 0).map((cell) => ({ row, cell })))
  const priced = review.rows.some((row) => row.kind === 'dish')
  const warningsOf = (warning: PriceReviewCell['warnings'][number]) => flagged.filter(({ cell }) => cell.warnings.includes(warning))
  const names = (entries: typeof flagged) => list([...new Set(entries.map(({ row }) => shortName(row.name, locale)))], locale)

  return (
    <>
      <ul className="ok-rows">
        {usual.map(([difference, columns]) => (
          <li key={difference}>
            <div>{list(columns.map((column) => columnName(column.key)), locale)}</div>
            <b>{differs(difference!)}</b>
          </li>
        ))}
        {priced && warningsOf('below_cost').length === 0 && (
          <li>
            <div>
              {t('ok.belowCost')}
              <small>{t('ok.belowCost.known')}</small>
            </div>
            <b>{t('ok.none')}</b>
          </li>
        )}
      </ul>
      {(['below_cost', 'far_from_others', 'proposed_twice'] as const).map((warning) =>
        warningsOf(warning).length === 0 ? null : (
          <p key={warning} className="ok-warn">
            <b>{names(warningsOf(warning))}</b> {t(`ok.warning.${warning}`)} {t('ok.warning.leftOut')}
          </p>
        ),
      )}
      {warningsOf('dish_below_cost').map(({ row, cell }) => (
        <p key={cell.changeId} className="ok-warn">
          <b>{shortName(row.name, locale)}</b> {fill(t('ok.warning.dish_below_cost'), { dishes: list(cell.dishesBelowCost, locale) })} {t('ok.warning.leftOut')}
        </p>
      ))}
      {odd.length > 0 && (
        <p className="ok-warn">
          {odd.slice(0, ODD_SHOWN).map((row) => (
            <span key={row.id} className="ok-block">
              <b>{fill(t('ok.odd'), { dish: shortName(row.name, locale) })}</b>
              {byDifference(row.odd, (entry) => entry.difference)
                .sort(([a], [b]) => Number(a === null) - Number(b === null))
                .map(([difference, entries]) => `${list(entries.map((entry) => columnName(entry.columnKey)), locale)} ${difference === null ? t('ok.noPrice') : differs(difference)}`)
                .join(locale === 'zh' ? '，' : '; ')}
              {locale === 'zh' ? '。' : '.'}
            </span>
          ))}
          {odd.length > ODD_SHOWN && <span className="ok-block">{fill(t('ok.odd.more'), { n: odd.length - ODD_SHOWN })}</span>}
          {t('ok.odd.what')}
        </p>
      )}
    </>
  )
}

function PriceDialog({
  row,
  cell,
  place,
  symbol,
  labels,
  included,
  canDecide,
  onClose,
  onToggle,
  onRefuse,
}: {
  row: PriceReviewRow
  cell: PriceReviewCell
  place: string
  symbol: string
  labels: Record<string, string>
  included: boolean
  canDecide: boolean
  onClose: () => void
  onToggle: () => void
  onRefuse: () => void
}) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [value, setValue] = useState(twoDecimals(cell.price))
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => reviseChange(tenantId, cell.changeId, { price: value.trim() }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['pending-changes'] })
      onClose()
    },
    onError: (e: Error) => setError(e.message),
  })
  return (
    <Dialog title={`${shortName(row.name, locale)} · ${place}`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const problem = numberProblem(value, 'price', t)
          if (problem) return setError(problem)
          if (twoDecimals(value.trim()) === twoDecimals(cell.price)) return onClose()
          save.mutate()
        }}
      >
        <label className="ok-field">
          {t('ok.price')}
          <span>
            {symbol} <input autoFocus inputMode="decimal" value={value} disabled={!canDecide} onChange={(event) => setValue(event.target.value)} />
          </span>
        </label>
        {row.cost && (
          <p className="ok-sub">
            {t('ok.cost')} {row.cost.complete ? '' : `${t('ok.atLeast')} `}
            {money(row.cost.amount, symbol)}
          </p>
        )}
        {error && <p className="settings-error">{error}</p>}
        {canDecide && (
          <p>
            <button type="submit" className="ok-btn" disabled={save.isPending}>
              {t('ok.save')}
            </button>{' '}
            <button type="button" className="ok-btn2" onClick={onToggle}>
              {t(included ? 'ok.leaveOut' : 'ok.include')}
            </button>
          </p>
        )}
      </form>
      <details>
        <summary>{t('ok.details')}</summary>
        <ChangeAbout proposedBy={cell.proposedBy} proposedAt={cell.proposedAt} provenanceId={cell.provenanceId} labels={labels} />
        {canDecide && (
          <button type="button" className="ok-link" onClick={onRefuse}>
            {t('ok.refuse')}
          </button>
        )}
      </details>
    </Dialog>
  )
}
