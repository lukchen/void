import { useQueries, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import {
  getDataSummary,
  getNeededAttention,
  getSalesSummary,
  getSystemStatus,
  hasAnyRows,
  listChanges,
  listEntityTypeDefs,
  type SalesRangeOption,
} from '../api/client.js'
import { ALL_STORES, useBusinessStore } from '../business/BusinessStoreContext.js'
import { MissingCostList } from '../components/MissingCostList.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { useRouter } from '../router/Router.js'
import { localized } from './data/shared.js'
import { useNeedsYourOk } from './ok/shared.js'
import type { TranslationKey } from '../i18n/translations.js'

// Item 3.11's first-run checklist, shown instead of the dashboard below
// for the whole of onboarding (backlog: "a new business sees 3.11's
// checklist, not a page of zeros" — extended by 3.23 to stay up until
// every step is done, not just until the first one is, since a
// dashboard of mostly zeros is no more useful than an empty one).
// A step is "done" as soon as the first of its five checks has any rows.
const CHECKLIST_STEPS: { key: TranslationKey; entityTypeKey: string }[] = [
  { key: 'checklist.store', entityTypeKey: 'store' },
  { key: 'checklist.suppliersAndIngredients', entityTypeKey: 'supplier' },
  { key: 'checklist.quotes', entityTypeKey: 'quote' },
  { key: 'checklist.recipes', entityTypeKey: 'recipe' },
  { key: 'checklist.dishesAndPrices', entityTypeKey: 'dish' },
]

const RANGE_OPTIONS: SalesRangeOption[] = ['today', '7d', '30d', 'custom']
const RANGE_LABEL_KEY: Record<SalesRangeOption, TranslationKey> = {
  today: 'overview.sales.range.today',
  '7d': 'overview.sales.range.7d',
  '30d': 'overview.sales.range.30d',
  custom: 'overview.sales.range.custom',
}

function formatTimestamp(value: string | null): string {
  return value ? new Date(value).toLocaleString() : ''
}

function NeededAttentionSection({ storeId }: { storeId: string | undefined }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const { navigate, setParams } = useRouter()
  const query = useQuery({
    queryKey: ['overview', 'needed-attention', tenantId, storeId ?? ALL_STORES],
    queryFn: () => getNeededAttention(tenantId, storeId),
  })
  const data = query.data
  const toDecide = useNeedsYourOk().data?.decisions.length ?? 0
  if (!data) return null

  const goToRecord = (entityTypeKey: string, id: string) => {
    setParams((p) => {
      p.set('type', entityTypeKey)
      p.set('id', id)
    })
    navigate('data')
  }
  const goToList = (entityTypeKey: string) => {
    setParams((p) => p.set('type', entityTypeKey))
    navigate('data')
  }

  const nothing =
    toDecide === 0 &&
    data.dishesWithIncompleteCost.length === 0 &&
    data.ingredientsWithoutPreferredQuote.length === 0 &&
    data.unmatchedOrderLines === 0

  return (
    <section className="overview-section">
      <h2>{t('overview.needed.title')}</h2>
      {nothing ? (
        <p>{t('overview.needed.none')}</p>
      ) : (
        <ul className="overview-needed-list">
          {toDecide > 0 && (
            <li>
              <button type="button" onClick={() => navigate('pending')}>
                {t('overview.needed.pendingChanges')}: {toDecide}
              </button>
            </li>
          )}
          {data.dishesWithIncompleteCost.length > 0 && (
            <li>
              {t('overview.needed.dishesIncomplete')}: {data.dishesWithIncompleteCost.length}
              <ul>
                {data.dishesWithIncompleteCost.map((dish) => (
                  <li key={dish.id}>
                    <button type="button" onClick={() => goToRecord('dish', dish.id)}>
                      {dish.nameZh || dish.nameEn || dish.id}
                    </button>
                    {dish.missing.length > 0 ? <MissingCostList missing={dish.missing} /> : ` — ${dish.error}`}
                  </li>
                ))}
              </ul>
            </li>
          )}
          {data.ingredientsWithoutPreferredQuote.length > 0 && (
            <li>
              {t('overview.needed.ingredientsNoQuote')}: {data.ingredientsWithoutPreferredQuote.length}
              <ul>
                {data.ingredientsWithoutPreferredQuote.map((ingredient) => (
                  <li key={ingredient.id}>
                    <button type="button" onClick={() => goToRecord('ingredient', ingredient.id)}>
                      {ingredient.nameZh || ingredient.nameEn || ingredient.id}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          )}
          {data.unmatchedOrderLines > 0 && (
            <li>
              <button type="button" onClick={() => goToList('order_line')}>
                {t('overview.needed.unmatchedOrderLines')}: {data.unmatchedOrderLines}
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}

function DataSummarySection() {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const summaryQuery = useQuery({
    queryKey: ['overview', 'data-summary', tenantId],
    queryFn: () => getDataSummary(tenantId),
  })
  // Same query key DataPage.tsx uses for the same data — one shared
  // cache entry, not a second fetch of the catalog's entity types.
  const typesQuery = useQuery({
    queryKey: ['catalog-entity-types', tenantId],
    queryFn: () => listEntityTypeDefs(tenantId),
  })

  if (!summaryQuery.data) return null
  const labelFor = (key: string) => {
    const match = typesQuery.data?.find((entityType) => entityType.key === key)
    return match ? localized(match.name, locale) : key
  }

  return (
    <section className="overview-section">
      <h2>{t('overview.summary.title')}</h2>
      <table>
        <thead>
          <tr>
            <th></th>
            <th>{t('overview.summary.count')}</th>
            <th>{t('overview.summary.lastUpdated')}</th>
          </tr>
        </thead>
        <tbody>
          {summaryQuery.data.map((row) => (
            <tr key={row.entityTypeKey}>
              <td>{labelFor(row.entityTypeKey)}</td>
              <td>{row.count}</td>
              <td>{row.lastUpdated ? formatTimestamp(row.lastUpdated) : t('overview.summary.never')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function SalesSection({ storeId }: { storeId: string | undefined }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const [range, setRange] = useState<SalesRangeOption>('today')
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [appliedCustom, setAppliedCustom] = useState<{ start: string; end: string } | null>(null)

  const enabled = range !== 'custom' || appliedCustom !== null
  const salesQuery = useQuery({
    queryKey: ['overview', 'sales', tenantId, storeId ?? ALL_STORES, range, appliedCustom?.start, appliedCustom?.end],
    queryFn: () => getSalesSummary(tenantId, { storeId, range, start: appliedCustom?.start, end: appliedCustom?.end }),
    enabled,
  })

  return (
    <section className="overview-section">
      <h2>{t('overview.sales.title')}</h2>
      <div className="overview-sales-range">
        {RANGE_OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            className={option === range ? 'overview-range-active' : ''}
            onClick={() => setRange(option)}
          >
            {t(RANGE_LABEL_KEY[option])}
          </button>
        ))}
      </div>
      {range === 'custom' && (
        <div className="overview-sales-custom">
          <label>
            {t('overview.sales.start')}
            <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
          </label>
          <label>
            {t('overview.sales.end')}
            <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={!customStart || !customEnd}
            onClick={() => setAppliedCustom({ start: customStart, end: customEnd })}
          >
            {t('overview.sales.apply')}
          </button>
        </div>
      )}
      {salesQuery.data && (
        <>
          <p className="overview-sales-hint">{t('overview.sales.grossSalesHint')}</p>
          {salesQuery.data.total.orders === 0 ? (
            <p>{t('overview.sales.empty')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th>{t('overview.sales.total')}</th>
                    <th>{t('overview.sales.orders')}</th>
                    <th>{t('overview.sales.itemsSold')}</th>
                    <th>{t('overview.sales.grossSales')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td></td>
                    <td>{salesQuery.data.total.orders}</td>
                    <td>{salesQuery.data.total.itemsSold}</td>
                    <td>{salesQuery.data.total.grossSales}</td>
                  </tr>
                </tbody>
              </table>
              <h3>{t('overview.sales.byStore')}</h3>
              <table>
                <thead>
                  <tr>
                    <th></th>
                    <th>{t('overview.sales.orders')}</th>
                    <th>{t('overview.sales.itemsSold')}</th>
                    <th>{t('overview.sales.grossSales')}</th>
                  </tr>
                </thead>
                <tbody>
                  {salesQuery.data.byStore.map((row) => (
                    <tr key={row.storeId}>
                      <td>{row.storeName}</td>
                      <td>{row.orders}</td>
                      <td>{row.itemsSold}</td>
                      <td>{row.grossSales}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3>{t('overview.sales.byChannel')}</h3>
              <table>
                <thead>
                  <tr>
                    <th></th>
                    <th>{t('overview.sales.orders')}</th>
                    <th>{t('overview.sales.itemsSold')}</th>
                    <th>{t('overview.sales.grossSales')}</th>
                  </tr>
                </thead>
                <tbody>
                  {salesQuery.data.byChannel.map((row) => (
                    <tr key={row.channelId}>
                      <td>{row.channelKey}</td>
                      <td>{row.orders}</td>
                      <td>{row.itemsSold}</td>
                      <td>{row.grossSales}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </section>
  )
}

function RecentActivitySection() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const query = useQuery({
    queryKey: ['overview', 'recent-activity', tenantId],
    // Reuses the existing list_changes tool (item 3.17) rather than a
    // second near-identical endpoint — see src/index.ts's comment above
    // the /overview routes.
    queryFn: () => listChanges(tenantId),
  })
  const rows = (query.data?.changes ?? []).slice(0, 20)

  return (
    <section className="overview-section">
      <h2>{t('overview.activity.title')}</h2>
      {rows.length === 0 ? (
        <p>{t('overview.activity.empty')}</p>
      ) : (
        <ul className="overview-activity-list">
          {rows.map((row) => (
            <li key={row.id}>
              {row.entityTypeKey} · {row.operation} · {t('overview.activity.by')} {row.proposedBy} ·{' '}
              {formatTimestamp(row.proposedAt)}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function SystemStatusSection() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const query = useQuery({
    queryKey: ['overview', 'system-status', tenantId],
    queryFn: () => getSystemStatus(tenantId),
    refetchInterval: 30_000,
  })
  const data = query.data
  if (!data) return null
  const label = (ok: boolean) => (ok ? t('overview.status.ok') : t('overview.status.down'))

  return (
    <section className="overview-section">
      <h2>{t('overview.status.title')}</h2>
      <ul className="overview-status-list">
        <li>
          {t('overview.status.database')}: {label(data.database)}
        </li>
        <li>
          {t('overview.status.jobWorker')}: {label(data.jobWorker)}
        </li>
        <li>
          {t('overview.status.liveConnection')}: {label(data.liveConnection)}
        </li>
        <li>
          {t('overview.status.lastFileReceived')}: {data.lastFileReceivedAt ? formatTimestamp(data.lastFileReceivedAt) : t('overview.summary.never')}
        </li>
      </ul>
    </section>
  )
}

export function OverviewPage() {
  const { t } = useLocale()
  const { tenantId, storeId } = useBusinessStore()
  const { navigate, setParams } = useRouter()

  const checklistResults = useQueries({
    queries: CHECKLIST_STEPS.map((step) => ({
      queryKey: ['checklist', tenantId, step.entityTypeKey],
      queryFn: () => hasAnyRows(tenantId, step.entityTypeKey),
    })),
  })
  const checklistLoaded = checklistResults.every((r) => r.data !== undefined)
  // Item 3.23: the checklist used to disappear for good the moment any
  // one step had a row, leaving a store that's, say, added its
  // suppliers but nothing else staring at a dashboard of zeros with no
  // sense of what to do next. It now stays up for the whole of
  // onboarding — until every step is done, not just until the first one
  // is.
  const stillOnboarding = checklistLoaded && checklistResults.some((r) => r.data === false)
  const nextStepIndex = checklistResults.findIndex((r) => r.data === false)

  const goTo = (entityTypeKey: string) => {
    setParams((p) => p.set('type', entityTypeKey))
    navigate('data')
  }

  const effectiveStoreId = storeId === ALL_STORES ? undefined : storeId

  return (
    <section className="overview-page">
      <h1>{t('nav.overview')}</h1>
      {!checklistLoaded ? null : stillOnboarding ? (
        <div className="checklist">
          <h2>{t('checklist.title')}</h2>
          {nextStepIndex >= 0 && CHECKLIST_STEPS[nextStepIndex] && (
            <p className="checklist-next">
              {t('checklist.next')} {t(CHECKLIST_STEPS[nextStepIndex].key)}
            </p>
          )}
          <ul>
            {CHECKLIST_STEPS.map((step, i) => {
              const done = checklistResults[i]?.data ?? false
              return (
                <li
                  key={step.entityTypeKey}
                  className={done ? 'checklist-item-done' : i === nextStepIndex ? 'checklist-item-next' : 'checklist-item-todo'}
                >
                  <button type="button" onClick={() => goTo(step.entityTypeKey)}>
                    {done ? '✓' : '○'} {t(step.key)}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ) : (
        <div className="overview-sections">
          <NeededAttentionSection storeId={effectiveStoreId} />
          <DataSummarySection />
          <SalesSection storeId={effectiveStoreId} />
          <RecentActivitySection />
          <SystemStatusSection />
        </div>
      )}
    </section>
  )
}
