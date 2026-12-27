import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { bulkApproveChanges, bulkRejectChanges, createEntityRow, getPriceEffects, reviseChange, type Decision, type DecisionItem } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { changeValue } from '../../changes.js'
import { decisionTitle, exactMoney, fill, list, money, numberProblem, percent, sentences, shortName, twoDecimals, unitName } from '../../decisions.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { localized } from '../data/shared.js'
import { ChangeAbout, Dialog, useCurrency, useTypes, type Decide } from './shared.js'

const MONEY_FIELDS: ReadonlySet<string> = new Set(['price', 'price_per_unit', 'pack_price', 'flat_fee', 'amount'])
const shownNumber = (field: string, value: string) => (MONEY_FIELDS.has(field) ? twoDecimals(value) : value)

// Several changes that are one thing to check: a list, its numbers
// corrected in place, and one button.
export function GroupPage({ decision, labels, channelsWithoutFee, canDecide, done }: { decision: Decision; labels: Record<string, string>; channelsWithoutFee: string[]; canDecide: boolean } & Decide) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const { typeName } = useTypes()
  const queryClient = useQueryClient()
  // `<change id>.<field>` -> what is typed there.
  const [typed, setTyped] = useState<Map<string, string>>(new Map())
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const quotes = decision.entityTypeKey === 'quote' && decision.operation === 'create'
  const fees = decision.entityTypeKey === 'channel_fee'

  const effects = useQuery({ queryKey: ['pending-changes', 'price-effects', tenantId], queryFn: () => getPriceEffects(tenantId), enabled: quotes })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['pending-changes'] })

  const given = (item: DecisionItem, field: string) => shownNumber(field, String(item.change.patch[field]))
  const valueOf = (item: DecisionItem, field: string) => typed.get(`${item.change.id}.${field}`) ?? given(item, field)
  const corrections = (item: DecisionItem): Record<string, string> =>
    Object.fromEntries(item.editable.filter((field) => valueOf(item, field).trim() !== given(item, field)).map((field) => [field, valueOf(item, field).trim()]))
  const problemOf = (item: DecisionItem) => item.editable.map((field) => numberProblem(valueOf(item, field), field, t)).find((problem) => problem !== null) ?? null
  const included = decision.items.filter((item) => !leftOut.has(item.change.id))
  const invalid = included.some((item) => problemOf(item) !== null)

  const approve = useMutation({
    mutationFn: async () => {
      const ids: string[] = []
      for (const item of included) {
        const values = corrections(item)
        ids.push(Object.keys(values).length > 0 ? (await reviseChange(tenantId, item.change.id, values)).id : item.change.id)
      }
      return bulkApproveChanges(tenantId, ids)
    },
    onSuccess: async (results) => {
      const ids = results.filter((result) => result.status === 'ok').map((result) => result.id)
      done(fill(t('ok.done'), { n: ids.length }), ids, results.flatMap((result) => (result.status === 'error' ? [result.error ?? ''] : [])))
      await refresh()
    },
    onError: async (e: Error) => {
      setConfirming(false)
      setError(e.message)
      await refresh()
    },
  })
  const refuse = useMutation({
    mutationFn: (id: string) => bulkRejectChanges(tenantId, [id]),
    onSuccess: async (results, id) => {
      done(t('ok.refused'), results[0]?.status === 'ok' ? [id] : [])
      await refresh()
    },
    onError: (e: Error) => setError(e.message),
  })

  // Said once when it is the same for all, else with each.
  const startOf = (item: DecisionItem) =>
    fees && item.change.patch.effective_at ? fill(t('ok.fees.since'), { date: new Date(String(item.change.patch.effective_at)).toLocaleDateString(locale, { dateStyle: 'medium' }) }) : ''
  const starts = [...new Set(decision.items.map(startOf))]
  const since = starts.length === 1 ? starts[0] : ''
  const beside = quotes || (fees && channelsWithoutFee.length > 0)

  return (
    <>
      <section className={`ok-card ${beside ? 'ok-c7' : 'ok-c8'}`}>
        <h1>{decisionTitle(decision, { t, typeName })}</h1>
        <p className="ok-sub">
          {sentences(
            [
              decision.sources.length > 0 && fill(t('ok.fromFiles'), { files: list(decision.sources, locale) }),
              since,
              decision.items.some((item) => item.editable.length > 0) && t(quotes && decision.estimated ? 'ok.estimates.fix' : 'ok.fix'),
            ],
            locale,
          )}
        </p>
        <ul className="ok-rows">
          {decision.items.map((item) => {
            const id = item.change.id
            const out = leftOut.has(id)
            const problem = out ? null : problemOf(item)
            return (
              <li key={id} className={out ? 'ok-out' : undefined}>
                <div>
                  <ItemName item={item} labels={labels} quotes={quotes} />
                  <ItemNote
                    item={item}
                    labels={labels}
                    affects={quotes ? (effects.data?.dishesByIngredient[String(item.change.patch.ingredient_id)] ?? 0) : null}
                    corrected={Object.keys(corrections(item)).length > 0}
                  />
                  {!since && startOf(item) && <small>{startOf(item)}</small>}
                </div>
                <span className="ok-inputs">
                  {item.editable.map((field) => (
                    <NumberField
                      key={field}
                      item={item}
                      field={field}
                      name={shortName(labels[item.change.rowId] ?? '', locale)}
                      value={valueOf(item, field)}
                      disabled={!canDecide || out || approve.isPending}
                      onChange={(value) => setTyped(new Map(typed).set(`${id}.${field}`, value))}
                    />
                  ))}
                </span>
                {problem && <div className="settings-error ok-wide">{problem}</div>}
                {!problem && Object.keys(corrections(item)).length > 0 && (
                  <div className="ok-wide ok-mute">
                    {fill(t('ok.changedFrom'), { value: Object.keys(corrections(item)).map((field) => given(item, field)).join(' / ') })}{' '}
                    <button
                      type="button"
                      className="ok-link"
                      onClick={() => {
                        const next = new Map(typed)
                        for (const field of item.editable) next.delete(`${id}.${field}`)
                        setTyped(next)
                      }}
                    >
                      {t('ok.undo')}
                    </button>
                  </div>
                )}
                <details className="ok-wide">
                  <summary>{out ? t('ok.leftOut') : t('ok.details')}</summary>
                  <ChangeAbout
                    proposedBy={item.change.proposedBy}
                    proposedAt={item.change.proposedAt}
                    provenanceId={item.change.patch.provenance_id as string | undefined}
                    reasons={item.change.riskReasons}
                    labels={labels}
                  />
                  {canDecide && (
                    <>
                      <button
                        type="button"
                        className="ok-link"
                        onClick={() => {
                          const next = new Set(leftOut)
                          if (!next.delete(id)) next.add(id)
                          setLeftOut(next)
                        }}
                      >
                        {t(out ? 'ok.include' : 'ok.leaveOut')}
                      </button>{' '}
                      <button type="button" className="ok-link" disabled={refuse.isPending} onClick={() => refuse.mutate(id)}>
                        {t('ok.refuse')}
                      </button>
                    </>
                  )}
                </details>
              </li>
            )
          })}
        </ul>
      </section>

      {quotes && effects.data && (
        <section className="ok-card ok-c5">
          <h2>{t('ok.after')}</h2>
          <ul className="ok-rows">
            <li>
              <div>{t('ok.after.better')}</div>
              <b>{fill(t('ok.dishes'), { n: effects.data.dishes })}</b>
            </li>
            {effects.data.completed.length > 0 && (
              <li>
                <div>
                  {t('ok.after.complete')}
                  <small>{list(effects.data.completed.map((name) => shortName(name, locale)), locale)}</small>
                </div>
                <b>{fill(t('ok.dishes'), { n: effects.data.completed.length })}</b>
              </li>
            )}
            <li>
              <div className="ok-mute">{t('ok.after.later')}</div>
            </li>
          </ul>
        </section>
      )}

      {fees && channelsWithoutFee.length > 0 && (
        <section className="ok-card ok-c5">
          <h2>{t('ok.fees.missing')}</h2>
          <p className="ok-sub">{t('ok.fees.missing.sub')}</p>
          <ul className="ok-rows">
            {channelsWithoutFee.map((id) => (
              <MissingFee key={id} channelId={id} name={shortName(labels[id] ?? '', locale)} canDecide={canDecide} />
            ))}
          </ul>
        </section>
      )}

      {canDecide && (
        <div className="ok-bar">
          <button type="button" className="ok-btn" disabled={included.length === 0 || invalid || approve.isPending} onClick={() => setConfirming(true)}>
            {fill(t(leftOut.size > 0 ? 'ok.confirmRest' : 'ok.confirmN'), { n: included.length })}
          </button>
          <span className="ok-mute">{leftOut.size > 0 ? fill(t('ok.leftOutN'), { n: leftOut.size }) : t(quotes && decision.estimated ? 'ok.estimates.effect' : fees ? 'ok.fees.effect' : 'ok.group.effect')}</span>
          {error && <span className="settings-error">{error}</span>}
        </div>
      )}

      {confirming && (
        <Dialog title={fill(t(quotes ? 'ok.quotes.ask' : fees ? 'ok.fees.ask' : 'ok.group.ask'), { n: included.length })} onClose={() => setConfirming(false)}>
          <p>
            {sentences([quotes && effects.data && effects.data.dishes > 0 ? fill(t('ok.quotes.askEffect'), { n: effects.data.dishes }) : undefined, t('ok.canUndo')], locale)}
          </p>
          <button type="button" className="ok-btn" disabled={approve.isPending} onClick={() => approve.mutate()}>
            {approve.isPending ? t('ok.saving') : fill(t('ok.confirmN'), { n: included.length })}
          </button>{' '}
          <button type="button" className="ok-btn2" disabled={approve.isPending} onClick={() => setConfirming(false)}>
            {t('ok.lookAgain')}
          </button>
        </Dialog>
      )}
    </>
  )
}

function ItemName({ item, labels, quotes }: { item: DecisionItem; labels: Record<string, string>; quotes: boolean }) {
  const { locale } = useLocale()
  const { typeName } = useTypes()
  // The supplier goes with the details of the price, below.
  const label = quotes ? labels[String(item.change.patch.ingredient_id)] : labels[item.change.rowId]
  return <>{label ? shortName(label, locale) : typeName(item.change.entityTypeKey)}</>
}

// What the name and the numbers beside it do not say yet.
function ItemNote({ item, labels, affects, corrected }: { item: DecisionItem; labels: Record<string, string>; affects: number | null; corrected: boolean }) {
  const { t, locale } = useLocale()
  const symbol = useCurrency()
  const { typeOf, typeName } = useTypes()
  const { patch, previousValues, entityTypeKey, operation } = item.change
  const notes: string[] = []
  if (entityTypeKey === 'quote' && operation === 'create') {
    const supplier = labels[String(patch.supplier_id)]
    if (supplier) notes.push(shortName(supplier, locale))
    if (affects) notes.push(fill(t('ok.affects'), { n: affects }))
  } else if (entityTypeKey === 'channel_fee') {
    // Worked out for the rate as it was entered, not for what is typed now.
    if (item.example && !corrected) notes.push(fill(t('ok.fees.example'), { dish: shortName(item.example.dish, locale), price: money(item.example.price, symbol), fee: money(item.example.fee, symbol) }))
  } else {
    for (const field of typeOf(entityTypeKey)?.fields ?? []) {
      if (!(field.key in patch) || field.key === 'provenance_id' || field.key.startsWith('name') || (operation === 'create' && item.editable.includes(field.key))) continue
      if (patch[field.key] === null && operation === 'create') continue
      const words = { labels, t, typeName }
      const shown = shortName(changeValue(patch[field.key], field, words), locale)
      notes.push(`${localized(field.name, locale)}${locale === 'zh' ? '：' : ': '}${operation === 'update' ? `${shortName(changeValue(previousValues?.[field.key], field, words), locale)} → ` : ''}${shown}`)
    }
  }
  if (item.now !== null) notes.push(fill(t('ok.nowIs'), { value: entityTypeKey === 'channel_fee' ? percent(item.now) : exactMoney(item.now, symbol) }))
  return notes.length > 0 ? <small>{notes.join(' · ')}</small> : null
}

function NumberField({ item, field, name, value, disabled, onChange }: { item: DecisionItem; field: string; name: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const { t, locale } = useLocale()
  const symbol = useCurrency()
  const { typeOf } = useTypes()
  const unit = typeof item.change.patch.unit === 'string' ? unitName(item.change.patch.unit, t) : null
  const fieldName = localized(typeOf(item.change.entityTypeKey)?.fields.find((candidate) => candidate.key === field)?.name, locale)
  // Named unless what is around it already says what it is.
  const known = item.change.entityTypeKey === 'quote' || field === 'commission_percent'
  const after = field === 'commission_percent' ? '%' : field === 'price_per_unit' && unit ? fill(t('ok.per'), { unit }) : field === 'pack_price' ? '/' : field === 'pack_quantity' ? unit : null
  return (
    <label>
      {!known && `${fieldName} `}
      {MONEY_FIELDS.has(field) && symbol}
      <input inputMode="decimal" value={value} disabled={disabled} aria-label={`${name} ${fieldName}`} onChange={(event) => onChange(event.target.value)} />
      {after}
    </label>
  )
}

// A channel that is sold on, whose rate nobody has entered. What is typed
// joins the list, to be confirmed with the others.
function MissingFee({ channelId, name, canDecide }: { channelId: string; name: string; canDecide: boolean }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => {
      const now = new Date()
      const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
      return createEntityRow(tenantId, 'channel_fee', { channel_id: channelId, commission_percent: value.trim(), effective_at: today })
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['pending-changes'] }),
    onError: (e: Error) => setError(e.message),
  })
  return (
    <li>
      <div>
        {fill(t('ok.fees.howMuch'), { channel: name })}
        <small>{t('ok.fees.canWait')}</small>
      </div>
      {!open && canDecide && (
        <button type="button" className="ok-btn2" onClick={() => setOpen(true)}>
          {t('ok.fees.enter')}
        </button>
      )}
      {open && (
        <form
          className="ok-wide ok-inline"
          onSubmit={(event) => {
            event.preventDefault()
            const problem = numberProblem(value, 'commission_percent', t)
            setError(problem)
            if (!problem) save.mutate()
          }}
        >
          <label>
            <input autoFocus inputMode="decimal" value={value} aria-label={name} onChange={(event) => setValue(event.target.value)} />%
          </label>
          <button type="submit" className="ok-btn" disabled={save.isPending}>
            {t('ok.save')}
          </button>
          <button type="button" className="ok-btn2" onClick={() => setOpen(false)}>
            {t('ok.cancel')}
          </button>
          <span className="ok-mute">{t('ok.fees.fromToday')}</span>
          {error && <span className="settings-error">{error}</span>}
        </form>
      )}
    </li>
  )
}
