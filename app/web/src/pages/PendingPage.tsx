import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { approveChange, getChangeHistory, putBackChanges, rejectChange, type Decision, type NeedsYourOk, type RecentDecision } from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { changeActor, changeValue } from '../changes.js'
import { decisionTitle, exactMoney, fill, list, recentTitle, shortName, unitName } from '../decisions.js'
import { useLocale } from '../i18n/LocaleContext.js'
import type { TranslationKey } from '../i18n/translations.js'
import { useRouter } from '../router/Router.js'
import { localized, namesFirst } from './data/shared.js'
import { FirstPricesPage, priceReviewQuery } from './ok/FirstPricesPage.js'
import { GroupPage } from './ok/GroupPage.js'
import { ChangeAbout, useCurrency, useNeedsYourOk, useTypes, type Decide } from './ok/shared.js'

function formatDate(value: string): string {
  return new Date(value).toLocaleString()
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

interface Notice {
  message: string
  undoIds: string[]
  failures: string[]
}

// Item 3.42: what the AI entered and the owner has not confirmed, one card
// per decision. /pending/<key> is one of them, open.
export function PendingPage() {
  const { t } = useLocale()
  const { role } = useBusinessStore()
  const { sub, navigate } = useRouter()
  const query = useNeedsYourOk()
  const [notice, setNotice] = useState<Notice | null>(null)
  const canDecide = role === 'owner'

  useEffect(() => {
    if (!notice || notice.failures.length > 0) return
    const timer = setTimeout(() => setNotice(null), 10_000)
    return () => clearTimeout(timer)
  }, [notice])

  const data = query.data
  if (!data) return <p>{query.isError ? t('ok.loadFailed') : t('common.loading')}</p>
  const open = data.decisions.find((decision) => decision.key === sub && decision.kind !== 'single')
  const done: Decide['done'] = (message, undoIds = [], failures = []) => {
    setNotice({ message, undoIds, failures })
    navigate('pending')
  }

  return (
    <div className="ok-page">
      {open && (
        <p className="ok-c12 ok-back">
          <button type="button" className="ok-link" onClick={() => navigate('pending')}>
            ‹ {t('nav.pending')}
          </button>
        </p>
      )}
      {!canDecide && data.decisions.length > 0 && <p className="ok-c12 ok-warn">{t('ok.ownerOnly')}</p>}
      {open?.kind === 'first_prices' && <FirstPricesPage decision={open} labels={data.labels} canDecide={canDecide} done={done} />}
      {open?.kind === 'group' && <GroupPage key={open.key} decision={open} labels={data.labels} channelsWithoutFee={data.channelsWithoutFee} canDecide={canDecide} done={done} />}
      {!open && <Overview data={data} canDecide={canDecide} done={done} />}
      {notice && <NoticeBar notice={notice} onClose={() => setNotice(null)} onUndone={(failures) => setNotice({ message: t('ok.undone'), undoIds: [], failures })} />}
    </div>
  )
}

function Overview({ data, canDecide, done }: { data: NeedsYourOk; canDecide: boolean } & Decide) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const { navigate } = useRouter()
  const { typeName } = useTypes()
  const queryClient = useQueryClient()
  const cards = data.decisions.filter((decision) => decision.kind !== 'single')
  const singles = data.decisions.filter((decision) => decision.kind === 'single')

  // The table of prices takes a moment to work out; it is read while the
  // owner is still reading this page.
  const hasPrices = cards.some((decision) => decision.kind === 'first_prices')
  useEffect(() => {
    if (hasPrices) void queryClient.prefetchQuery({ ...priceReviewQuery(tenantId), staleTime: 60_000 })
  }, [hasPrices, queryClient, tenantId])

  const about = (decision: Decision): string => {
    if (decision.kind === 'first_prices') {
      const n = decision.channelIds.length
      return [n > 0 && fill(t('ok.sub.channels'), { n }), decision.optionPrices > 0 && decision.optionPrices < decision.count && t('ok.sub.options')].filter(Boolean).join(locale === 'zh' ? '，' : ', ')
    }
    const names = decision.items.map((item) => (decision.entityTypeKey === 'quote' ? data.labels[String(item.change.patch.ingredient_id)] : data.labels[item.change.rowId])).filter((name) => name !== undefined)
    const shown = list(names.slice(0, 3).map((name) => shortName(name, locale)), locale)
    return names.length > 3 ? fill(t('ok.sub.andMore'), { names: shown }) : shown
  }

  return (
    <>
      <header className="ok-c12">
        <h1>{t('nav.pending')}</h1>
        <p className="ok-sub">{t(data.decisions.length > 0 ? 'ok.intro' : 'ok.empty')}</p>
        {cards.length > 0 && (
          <div className="ok-cards">
            {cards.map((decision) => (
              <div key={decision.key} className="ok-card ok-decision">
                <div>
                  <strong>{decisionTitle(decision, { t, typeName })}</strong>
                  <span>{about(decision)}</span>
                </div>
                <button type="button" className="ok-btn" onClick={() => navigate('pending', decision.key)}>
                  {t('ok.check')}
                </button>
              </div>
            ))}
          </div>
        )}
        {data.waiting > 0 && <p className="ok-sub ok-waiting">{fill(t('ok.waiting'), { n: data.waiting })}</p>}
      </header>
      {singles.length > 0 && (
        <section className={`ok-card ${data.recent.length > 0 ? 'ok-c7' : 'ok-c12'}`}>
          <h2>{t('ok.singles')}</h2>
          <p className="ok-sub">{t('ok.singles.sub')}</p>
          <ul className="ok-rows">
            {singles.map((decision) => (
              <Single key={decision.key} decision={decision} labels={data.labels} canDecide={canDecide} done={done} />
            ))}
          </ul>
        </section>
      )}
      {data.recent.length > 0 && (
        <section className={`ok-card ${singles.length > 0 ? 'ok-c5' : 'ok-c12'}`}>
          <h2>{t('ok.recent')}</h2>
          <p className="ok-sub">{t('ok.recent.sub')}</p>
          <ul className="ok-rows">
            {data.recent.map((recent) => (
              <Recent key={recent.key} recent={recent} labels={data.labels} canDecide={canDecide} done={done} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

// Rule 8: a price in force, or anything on allergens, one at a time, with
// what it is now next to what it becomes.
function Single({ decision, labels, canDecide, done }: { decision: Decision; labels: Record<string, string>; canDecide: boolean } & Decide) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const { typeOf, typeName } = useTypes()
  const symbol = useCurrency()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const { change, now } = decision.items[0]!
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['pending-changes'] })
  const approve = useMutation({
    mutationFn: () => approveChange(tenantId, change.id),
    onSuccess: async () => {
      done(fill(t('ok.done'), { n: 1 }), [change.id])
      await refresh()
    },
    onError: (e: Error) => setError(e.message),
  })
  const refuse = useMutation({
    mutationFn: () => rejectChange(tenantId, change.id),
    onSuccess: async () => {
      done(t('ok.kept'), [change.id])
      await refresh()
    },
    onError: (e: Error) => setError(e.message),
  })
  const busy = approve.isPending || refuse.isPending

  const priceKey = ['price', 'price_per_unit'].find((key) => typeof change.patch[key] === 'string')
  const name = shortName(labels[change.rowId] ?? '', locale) || typeName(change.entityTypeKey)
  const words = { labels, t, typeName }
  const known = namesFirst(typeOf(change.entityTypeKey)?.fields ?? []).filter((field) => field.key in change.patch && field.key !== 'provenance_id')
  // For a price, the price says it; anything else that changes with it is
  // listed under it.
  const others = known.filter((field) => !(now !== null && (field.key === priceKey || change.operation === 'create')))
  const per = typeof change.patch.unit === 'string' ? `/${unitName(change.patch.unit, t)}` : ''
  return (
    <li>
      <div>
        <strong>{name}</strong>
        {others.map((field) => (
          <small key={field.key}>
            {localized(field.name, locale)}
            {locale === 'zh' ? '：' : ': '}
            {change.operation === 'update' && `${shortName(changeValue(change.previousValues?.[field.key], field, words), locale)} → `}
            {shortName(changeValue(change.patch[field.key], field, words), locale)}
          </small>
        ))}
        {now !== null && <small>{t('ok.singles.effect')}</small>}
      </div>
      {now !== null && priceKey && (
        <b>
          {exactMoney(now, symbol)} → {exactMoney(change.patch[priceKey] as string, symbol)}
          {per}
        </b>
      )}
      {canDecide && (
        <div className="ok-wide ok-inline">
          <button type="button" className="ok-btn" disabled={busy} onClick={() => approve.mutate()}>
            {t(now !== null ? 'ok.useNew' : 'ok.confirm')}
          </button>
          <button type="button" className="ok-btn2" disabled={busy} onClick={() => refuse.mutate()}>
            {now !== null ? fill(t('ok.keep'), { value: exactMoney(now, symbol) }) : t(change.operation === 'update' ? 'ok.keepAsIs' : 'ok.refuse')}
          </button>
        </div>
      )}
      {error && <div className="settings-error ok-wide">{error}</div>}
      <details className="ok-wide">
        <summary>{t('ok.details')}</summary>
        <ChangeAbout proposedBy={change.proposedBy} proposedAt={change.proposedAt} provenanceId={change.patch.provenance_id as string | undefined} reasons={change.riskReasons} labels={labels} />
        {change.operation === 'update' && <ChangeHistory entityTypeKey={change.entityTypeKey} rowId={change.rowId} />}
      </details>
    </li>
  )
}

function usePutBack(onDone: (failures: string[]) => void) {
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => putBackChanges(tenantId, ids),
    onSuccess: async (results) => {
      onDone(results.flatMap((result) => (result.status === 'error' ? [result.error ?? ''] : [])))
      await queryClient.invalidateQueries()
    },
    onError: (e: Error) => onDone([e.message]),
  })
}

function Recent({ recent, labels, canDecide, done }: { recent: RecentDecision; labels: Record<string, string>; canDecide: boolean } & Decide) {
  const { t, locale } = useLocale()
  const { typeName } = useTypes()
  const putBack = usePutBack((failures) => done(t('ok.undone'), [], failures))
  const label = recent.rowId ? labels[recent.rowId] : undefined
  return (
    <li>
      <div>
        {recentTitle(recent, label && shortName(label, locale), { t, typeName })}
        <small>
          {t(recent.status === 'approved' ? 'ok.recent.approved' : 'ok.recent.rejected')} · {new Date(recent.decidedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
        </small>
      </div>
      {canDecide && (
        <button type="button" className="ok-btn2" disabled={putBack.isPending} onClick={() => putBack.mutate(recent.changeIds)}>
          {t('ok.undo')}
        </button>
      )}
    </li>
  )
}

function NoticeBar({ notice, onClose, onUndone }: { notice: Notice; onClose: () => void; onUndone: (failures: string[]) => void }) {
  const { t } = useLocale()
  const putBack = usePutBack(onUndone)
  return (
    <div className="ok-notice" role="status">
      <div>
        {notice.failures.length > 0 ? fill(t('ok.failed'), { n: notice.failures.length }) : notice.message}
        {notice.failures.length > 0 && (
          <details>
            <summary>{t('ok.details')}</summary>
            {[...new Set(notice.failures)].map((failure) => (
              <div key={failure}>{failure}</div>
            ))}
          </details>
        )}
      </div>
      {notice.undoIds.length > 0 && (
        <button type="button" disabled={putBack.isPending} onClick={() => putBack.mutate(notice.undoIds)}>
          {t('ok.undo')}
        </button>
      )}
      <button type="button" aria-label={t('ok.close')} onClick={onClose}>
        ×
      </button>
    </div>
  )
}
