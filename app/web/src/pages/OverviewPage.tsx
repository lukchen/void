import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Decimal } from 'decimal.js'
import { useState } from 'react'
import {
  createEntityRow,
  getNeededAttention,
  getSalesSummary,
  getSystemStatus,
  hasAnyRows,
  listEntities,
  putBackChanges,
  readEntityRow,
  updateEntityRow,
  type AttentionGap,
  type DishCostRow,
  type SalesRangeOption,
} from '../api/client.js'
import { ALL_STORES, useBusinessStore } from '../business/BusinessStoreContext.js'
import { fill, list, money, numberProblem, shortName, unitName } from '../decisions.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { useRouter } from '../router/Router.js'
import { DecisionCards, useCurrency, useNeedsYourOk } from './ok/shared.js'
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

// "Database, job queue and live connection are hidden while they work. If
// one fails, say what the owner should do." (item 3.43) — the full detail
// lives in Settings (DeveloperDetailsSection) and is read from the same
// query, so there is one definition of "healthy", not two.
function SystemWarning() {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const { navigate } = useRouter()
  const query = useQuery({ queryKey: ['overview', 'system-status', tenantId], queryFn: () => getSystemStatus(tenantId), refetchInterval: 30_000 })
  const data = query.data
  if (!data) return null
  const problems = [!data.database && t('overview.status.database'), !data.jobWorker && t('overview.status.jobWorker'), !data.liveConnection && t('overview.status.liveConnection')].filter(
    (name): name is string => Boolean(name),
  )
  if (problems.length === 0) return null

  return (
    <p className="ok-c12 ok-warn">
      {fill(t('overview.status.warn'), { names: list(problems, locale) })}{' '}
      <button type="button" className="ok-link" onClick={() => navigate('settings')}>
        {t('nav.settings')}
      </button>
    </p>
  )
}

// Item 3.43's top block: the same cards the Pending page shows, reusing
// `useNeedsYourOk` so the badge, the Pending page and Home can never
// disagree on what needs the owner's OK.
function NeedsYourOkSection() {
  const { t } = useLocale()
  const { navigate } = useRouter()
  const data = useNeedsYourOk().data
  if (!data) return null
  const cards = data.decisions.filter((decision) => decision.kind !== 'single')
  const singles = data.decisions.filter((decision) => decision.kind === 'single')
  if (cards.length === 0 && singles.length === 0) return null

  return (
    <section className="ok-card ok-c12">
      <h2>{t('nav.pending')}</h2>
      <DecisionCards data={data} onOpen={(key) => navigate('pending', key)} />
      {singles.length > 0 && (
        <p className="ok-sub">
          {fill(t('overview.ok.singles'), { n: singles.length })}{' '}
          <button type="button" className="ok-link" onClick={() => navigate('pending')}>
            {t('ok.check')}
          </button>
        </p>
      )}
      {cards.length > 0 && (
        <button type="button" className="ok-link" onClick={() => navigate('pending')}>
          {t('overview.ok.seeAll')}
        </button>
      )}
    </section>
  )
}

// Item 3.43: "至少" rather than the mockup's own "约" — this app already
// says "at least" everywhere else a partial cost is shown (FirstPricesPage),
// and a partial sum can only be a lower bound, never an over- or
// under-estimate — so this keeps the one phrasing rather than adding a
// second one for the same fact (rule 5's spirit).
function costCell(row: DishCostRow, symbol: string, t: (key: TranslationKey) => string): string {
  if (row.complete && row.totalCost !== null) return money(row.totalCost, symbol)
  if (row.costSoFar !== null) return `${t('ok.atLeast')} ${money(row.costSoFar, symbol)}`
  return t('overview.dishes.unknown')
}

const DEFAULT_DISH_ROWS = 8

// A dish missing its recipe entirely knows nothing at all — reading as
// "no recipe" rather than "1 short" is what tells that apart from a dish
// that is merely missing one price or amount (item 3.43, checked
// 2026-12-28).
function accuracyTag(row: DishCostRow, t: (key: TranslationKey) => string) {
  if (row.complete) return <span className="ok-tag ok-tag-good">{t('overview.dishes.complete')}</span>
  if (row.missing.some((item) => item.kind === 'recipe')) return <span className="ok-tag ok-tag-bad">{t('overview.dishes.noRecipe')}</span>
  if (row.missing.length > 0) return <span className="ok-tag ok-tag-warn">{fill(t('overview.dishes.missing'), { n: row.missing.length })}</span>
  return <span className="ok-tag ok-tag-bad">{t('overview.dishes.unknown')}</span>
}

// `comboIds`: dishes that are themselves made of other dishes
// (dish_components) are left off entirely — their own cost is just the
// sum of what their parts already show here, so listing both would only
// repeat the same gaps. Checked on the real data 2026-12-28: a full,
// unfiltered 49-row table made this page 2600 px tall with the gaps
// list beside it staying short — the very complaint this item exists to
// fix — so only the first few show, the rest behind "全部", same pattern
// as the gaps list.
function DishCostTable({ rows, comboIds }: { rows: DishCostRow[]; comboIds: Set<string> }) {
  const { t, locale } = useLocale()
  const { setParams, navigate } = useRouter()
  const symbol = useCurrency()
  const [showAll, setShowAll] = useState(false)
  const sellable = rows.filter((row) => !comboIds.has(row.id))
  if (sellable.length === 0) return null
  // Item 3.50: by takeout (自取) price, highest first — with no course or
  // kind field on a dish (rule 11: nothing here may assume this tenant's
  // own menu categories), mains sort to the top on their own because they
  // cost more than a side or a drink, which is exactly the eight the
  // mock-up wants shown without naming a single category. A dish with no
  // price yet sorts last, then alphabetically among ties.
  const sorted = [...sellable].sort((a, b) => {
    if ((a.price === null) !== (b.price === null)) return a.price === null ? 1 : -1
    const byPrice = a.price !== null && b.price !== null ? new Decimal(b.price).comparedTo(a.price) : 0
    return byPrice || (a.nameZh ?? a.nameEn ?? '').localeCompare(b.nameZh ?? b.nameEn ?? '', locale)
  })
  const shown = showAll ? sorted : sorted.slice(0, DEFAULT_DISH_ROWS)
  const goTo = (id: string) => {
    setParams((p) => {
      p.set('type', 'dish')
      p.set('id', id)
    })
    navigate('data')
  }

  return (
    <section className="ok-card ok-c7">
      <h2>{t('overview.dishes.title')}</h2>
      <table className="ok-prices">
        <thead>
          <tr>
            <th>{t('overview.dishes.dish')}</th>
            <th className="ok-n">{t('overview.dishes.price')}</th>
            <th className="ok-n">{t('overview.dishes.cost')}</th>
            <th>{t('overview.dishes.accuracy')}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.id}>
              <td>
                <button type="button" className="ok-price" onClick={() => goTo(row.id)}>
                  {row.nameZh || row.nameEn || row.id}
                </button>
              </td>
              <td className="ok-n">{row.price ? money(row.price, symbol) : '—'}</td>
              <td className="ok-n">{costCell(row, symbol, t)}</td>
              <td>{accuracyTag(row, t)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > DEFAULT_DISH_ROWS && (
        <button type="button" className="ok-link" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t('overview.gaps.showFewer') : fill(t('overview.gaps.showAll'), { n: sorted.length })}
        </button>
      )}
    </section>
  )
}

function today(): string {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

type QuoteGap = Extract<AttentionGap, { kind: 'quote' }>
type AmountGap = Extract<AttentionGap, { kind: 'amount' }>

// The owner's own question, in her words (rule 13) — the mock-up's own
// phrasing ("牛油多少钱一磅？"), not the entity-key-shaped reasons
// `cost.missing.*` gives the AI and the dish detail page. `quote` is the
// one exception: its question also names a unit, which needs its own
// ingredient lookup, so QuoteGapRow builds it separately instead of
// calling this.
function gapQuestion(gap: AttentionGap, name: string, t: (key: TranslationKey) => string): string {
  switch (gap.kind) {
    case 'amount':
      return fill(t('overview.gaps.ask.amount'), { name })
    case 'recipe':
      return fill(t('overview.gaps.ask.recipe'), { name })
    case 'choice':
      return fill(t('overview.gaps.ask.choice'), { name })
    case 'swap':
      return fill(t('overview.gaps.ask.swap'), { name })
    case 'option_amount':
      return fill(t('overview.gaps.ask.option_amount'), { name })
    case 'option_price':
      return fill(t('overview.gaps.ask.option_price'), { name })
    case 'dish_price':
      return fill(t('overview.gaps.ask.dish_price'), { name })
    case 'conversion':
      return fill(t('overview.gaps.ask.conversion'), { name, fromUnit: gap.fromUnit, toUnit: gap.toUnit })
    default:
      return name
  }
}

// Filling a quote is the one gap whose fix is a single, unambiguous
// value shared by every dish that needs it (the ingredient's own
// preferred quote) — so it fills in place, saves instantly (risk tier
// `auto` for a brand-new quote, writer/service.ts's resolveRiskTier) and
// can be undone.
function FillQuote({ gap, known }: { gap: QuoteGap; known: ReturnType<typeof useQuery<{ baseUnit: string; supplierId: string | null }>> }) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const symbol = useCurrency()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [price, setPrice] = useState('')
  const [supplier, setSupplier] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [savedChangeId, setSavedChangeId] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: () =>
      createEntityRow(tenantId, 'quote', {
        ingredient_id: gap.id,
        supplier_id: known.data?.supplierId || supplier.trim(),
        price_per_unit: price.trim(),
        unit: known.data?.baseUnit,
        preferred: true,
        quoted_at: today(),
      }),
    onSuccess: async (result) => {
      setSavedChangeId(result.id)
      setOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['overview', 'needed-attention'] })
    },
    onError: (e: Error) => setError(e.message),
  })

  const undo = useMutation({
    mutationFn: (id: string) => putBackChanges(tenantId, [id]),
    onSuccess: async () => {
      setSavedChangeId(null)
      await queryClient.invalidateQueries({ queryKey: ['overview', 'needed-attention'] })
    },
  })

  if (savedChangeId) {
    return (
      <span className="ok-inline">
        {t('overview.gaps.saved')}
        <button type="button" className="ok-link" disabled={undo.isPending} onClick={() => undo.mutate(savedChangeId)}>
          {t('ok.undo')}
        </button>
      </span>
    )
  }

  if (!open) {
    return (
      <button type="button" className="ok-btn2" onClick={() => setOpen(true)}>
        {t('overview.gaps.fillPrice')}
      </button>
    )
  }

  const needsSupplier = known.data !== undefined && !known.data.supplierId

  return (
    <form
      className="ok-wide ok-inline"
      onSubmit={(event) => {
        event.preventDefault()
        const problem = numberProblem(price, 'price_per_unit', t)
        if (problem) return setError(problem)
        if (needsSupplier && !supplier.trim()) return setError(t('overview.gaps.supplierHint'))
        setError(null)
        save.mutate()
      }}
    >
      <label>
        {symbol} <input autoFocus inputMode="decimal" value={price} aria-label={shortName(gap.name, locale)} onChange={(event) => setPrice(event.target.value)} />
        {known.data?.baseUnit ? `/${unitName(known.data.baseUnit, t)}` : ''}
      </label>
      {needsSupplier && (
        <label>
          {t('overview.gaps.supplier')}
          <input value={supplier} onChange={(event) => setSupplier(event.target.value)} />
        </label>
      )}
      <button type="submit" className="ok-btn" disabled={save.isPending || known.isPending}>
        {t('ok.save')}
      </button>
      <button type="button" className="ok-btn2" onClick={() => setOpen(false)}>
        {t('ok.cancel')}
      </button>
      {error && <span className="settings-error">{error}</span>}
    </form>
  )
}

// The label and the fill form share one lookup: the unit the question
// asks a price "per" is the same unit the form needs (item 3.43's own
// mock-up asks "牛油多少钱一磅？" rather than naming the ingredient
// alone), and the supplier nobody need be asked for — whoever this
// ingredient was last quoted by, if anyone ("ask for the supplier only
// if it cannot be told").
function QuoteGapRow({ gap }: { gap: QuoteGap }) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const known = useQuery({
    queryKey: ['overview', 'last-quote', tenantId, gap.id],
    queryFn: async () => {
      const [ingredient, lastQuotes] = await Promise.all([
        readEntityRow(tenantId, 'ingredient', gap.id),
        listEntities(tenantId, 'quote', { filters: { ingredient_id: gap.id }, sort: 'quoted_at', order: 'desc', limit: 1 }),
      ])
      return {
        baseUnit: (ingredient?.base_unit as string | undefined) ?? '',
        // /entities/:type (listEntities) returns the raw Drizzle row —
        // camelCase JS property names, unlike the snake_case catalog keys
        // read_<entity> (readEntityRow) returns.
        supplierId: (lastQuotes.rows[0]?.supplierId as string | undefined) ?? null,
      }
    },
  })
  const name = shortName(gap.name, locale)
  const question = known.data?.baseUnit ? fill(t('overview.gaps.ask.quote'), { name, unit: unitName(known.data.baseUnit, t) }) : name

  return (
    <>
      <div>
        <strong>{question}</strong>
        <small>{fill(t('overview.gaps.affects'), { n: gap.affectedDishIds.length })}</small>
      </div>
      <FillQuote gap={gap} known={known} />
    </>
  )
}

// Item 3.43 (checked 2026-12-28): a missing amount gets the same
// fill-in-place treatment a missing price does. This is safe because the
// gap is only raised for a `recipe_line` that still has no amount at all
// ("适量"/to-taste) — filling one shared number writes it to every such
// row for this ingredient, never overwriting a real amount someone
// already entered (those rows never reported this gap in the first
// place, so they are never touched).
function FillAmount({ gap, name }: { gap: AmountGap; name: string }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [quantity, setQuantity] = useState('')
  const [unit, setUnit] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [savedChangeIds, setSavedChangeIds] = useState<string[] | null>(null)

  const known = useQuery({
    queryKey: ['overview', 'missing-amount', tenantId, gap.id],
    queryFn: async () => {
      const [ingredient, lines] = await Promise.all([
        readEntityRow(tenantId, 'ingredient', gap.id),
        listEntities(tenantId, 'recipe_line', { filters: { ingredient_id: gap.id, quantity: null } }),
      ])
      return { baseUnit: (ingredient?.base_unit as string | undefined) ?? '', lineIds: lines.rows.map((row) => row.id as string) }
    },
    enabled: open,
  })

  const save = useMutation({
    mutationFn: async () => {
      const ids = known.data?.lineIds ?? []
      const results = await Promise.all(ids.map((id) => updateEntityRow(tenantId, 'recipe_line', id, { quantity: quantity.trim(), unit: unit.trim(), quantity_note: null })))
      return results.map((result) => result.id)
    },
    onSuccess: async (ids) => {
      setSavedChangeIds(ids)
      setOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['overview', 'needed-attention'] })
    },
    onError: (e: Error) => setError(e.message),
  })

  const undo = useMutation({
    mutationFn: (ids: string[]) => putBackChanges(tenantId, ids),
    onSuccess: async () => {
      setSavedChangeIds(null)
      await queryClient.invalidateQueries({ queryKey: ['overview', 'needed-attention'] })
    },
  })

  if (savedChangeIds) {
    return (
      <span className="ok-inline">
        {t('overview.gaps.saved')}
        <button type="button" className="ok-link" disabled={undo.isPending} onClick={() => undo.mutate(savedChangeIds)}>
          {t('ok.undo')}
        </button>
      </span>
    )
  }

  if (!open) {
    return (
      <button type="button" className="ok-btn2" onClick={() => setOpen(true)}>
        {t('overview.gaps.fillAmount')}
      </button>
    )
  }

  return (
    <form
      className="ok-wide ok-inline"
      onSubmit={(event) => {
        event.preventDefault()
        const problem = numberProblem(quantity, 'quantity', t)
        if (problem) return setError(problem)
        if (!unit.trim()) return setError(t('overview.gaps.unitHint'))
        setError(null)
        save.mutate()
      }}
    >
      <label>
        {t('overview.gaps.quantity')} <input autoFocus inputMode="decimal" value={quantity} aria-label={name} onChange={(event) => setQuantity(event.target.value)} />
      </label>
      <label>
        {t('overview.gaps.unit')} <input value={unit} placeholder={known.data?.baseUnit} onChange={(event) => setUnit(event.target.value)} />
      </label>
      <button type="submit" className="ok-btn" disabled={save.isPending || known.isPending}>
        {t('ok.save')}
      </button>
      <button type="button" className="ok-btn2" onClick={() => setOpen(false)}>
        {t('ok.cancel')}
      </button>
      {error && <span className="settings-error">{error}</span>}
    </form>
  )
}

function GapsList({ gaps }: { gaps: AttentionGap[] }) {
  const { t, locale } = useLocale()
  const { setParams, navigate } = useRouter()
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? gaps : gaps.slice(0, 5)
  const goToEntity = (entityTypeKey: string, id: string) => {
    setParams((p) => {
      p.set('type', entityTypeKey)
      p.set('id', id)
    })
    navigate('data')
  }
  const goToDishes = () => {
    setParams((p) => p.set('type', 'dish'))
    navigate('data')
  }

  return (
    <section className="ok-card ok-c5">
      <h2>{t('overview.gaps.title')}</h2>
      {gaps.length === 0 ? (
        <p className="ok-sub">{t('overview.gaps.allGood')}</p>
      ) : (
        <>
          <ul className="ok-rows">
            {shown.map((gap) => {
              if (gap.kind === 'no_recipe') {
                return (
                  <li key="no_recipe">
                    <div>
                      <button type="button" className="ok-price" onClick={goToDishes}>
                        {fill(t('overview.gaps.noRecipe'), { n: gap.affectedDishIds.length })}
                      </button>
                    </div>
                  </li>
                )
              }
              const key = `${gap.kind} ${gap.entityTypeKey} ${gap.id}`
              const name = shortName(gap.name, locale)
              if (gap.kind === 'quote') return (
                <li key={key}>
                  <QuoteGapRow gap={gap} />
                </li>
              )
              if (gap.kind === 'amount') {
                return (
                  <li key={key}>
                    <div>
                      <strong>{gapQuestion(gap, name, t)}</strong>
                      <small>{fill(t('overview.gaps.affects'), { n: gap.affectedDishIds.length })}</small>
                    </div>
                    <FillAmount gap={gap} name={name} />
                  </li>
                )
              }
              return (
                <li key={key}>
                  <div>
                    <button type="button" className="ok-price" onClick={() => goToEntity(gap.entityTypeKey, gap.id)}>
                      {gapQuestion(gap, name, t)}
                    </button>
                    <small>{fill(t('overview.gaps.affects'), { n: gap.affectedDishIds.length })}</small>
                  </div>
                </li>
              )
            })}
          </ul>
          {gaps.length > 5 && (
            <button type="button" className="ok-link" onClick={() => setShowAll((v) => !v)}>
              {showAll ? t('overview.gaps.showFewer') : fill(t('overview.gaps.showAll'), { n: gaps.length })}
            </button>
          )}
        </>
      )}
    </section>
  )
}

function SalesSection({ storeId, unmatchedOrderLines }: { storeId: string | undefined; unmatchedOrderLines: number }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const [range, setRange] = useState<SalesRangeOption>('today')
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [appliedCustom, setAppliedCustom] = useState<{ start: string; end: string } | null>(null)
  const { navigate, setParams } = useRouter()

  const enabled = range !== 'custom' || appliedCustom !== null
  const salesQuery = useQuery({
    queryKey: ['overview', 'sales', tenantId, storeId ?? ALL_STORES, range, appliedCustom?.start, appliedCustom?.end],
    queryFn: () => getSalesSummary(tenantId, { storeId, range, start: appliedCustom?.start, end: appliedCustom?.end }),
    enabled,
  })

  return (
    <section className="ok-card ok-c12">
      <h2>{t('overview.sales.title')}</h2>
      <div className="overview-sales-range">
        {RANGE_OPTIONS.map((option) => (
          <button key={option} type="button" className={option === range ? 'ok-btn' : 'ok-btn2'} onClick={() => setRange(option)}>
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
          <button type="button" disabled={!customStart || !customEnd} onClick={() => setAppliedCustom({ start: customStart, end: customEnd })}>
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
              <table className="ok-prices">
                <thead>
                  <tr>
                    <th>{t('overview.sales.total')}</th>
                    <th className="ok-n">{t('overview.sales.orders')}</th>
                    <th className="ok-n">{t('overview.sales.itemsSold')}</th>
                    <th className="ok-n">{t('overview.sales.grossSales')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td></td>
                    <td className="ok-n">{salesQuery.data.total.orders}</td>
                    <td className="ok-n">{salesQuery.data.total.itemsSold}</td>
                    <td className="ok-n">{salesQuery.data.total.grossSales}</td>
                  </tr>
                </tbody>
              </table>
              <h3>{t('overview.sales.byStore')}</h3>
              <table className="ok-prices">
                <thead>
                  <tr>
                    <th></th>
                    <th className="ok-n">{t('overview.sales.orders')}</th>
                    <th className="ok-n">{t('overview.sales.itemsSold')}</th>
                    <th className="ok-n">{t('overview.sales.grossSales')}</th>
                  </tr>
                </thead>
                <tbody>
                  {salesQuery.data.byStore.map((row) => (
                    <tr key={row.storeId}>
                      <td>{row.storeName}</td>
                      <td className="ok-n">{row.orders}</td>
                      <td className="ok-n">{row.itemsSold}</td>
                      <td className="ok-n">{row.grossSales}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3>{t('overview.sales.byChannel')}</h3>
              <table className="ok-prices">
                <thead>
                  <tr>
                    <th></th>
                    <th className="ok-n">{t('overview.sales.orders')}</th>
                    <th className="ok-n">{t('overview.sales.itemsSold')}</th>
                    <th className="ok-n">{t('overview.sales.grossSales')}</th>
                  </tr>
                </thead>
                <tbody>
                  {salesQuery.data.byChannel.map((row) => (
                    <tr key={row.channelId}>
                      <td>{row.channelKey}</td>
                      <td className="ok-n">{row.orders}</td>
                      <td className="ok-n">{row.itemsSold}</td>
                      <td className="ok-n">{row.grossSales}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
      {unmatchedOrderLines > 0 && (
        <p className="ok-sub">
          {fill(t('overview.sales.unmatched'), { n: unmatchedOrderLines })}{' '}
          <button
            type="button"
            className="ok-link"
            onClick={() => {
              setParams((p) => p.set('type', 'order_line'))
              navigate('data')
            }}
          >
            {t('ok.check')}
          </button>
        </p>
      )}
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
  const hasOrders = useQuery({ queryKey: ['overview', 'has-orders', tenantId], queryFn: () => hasAnyRows(tenantId, 'order') })
  // Item 3.43 (checked 2026-12-28): "every write starts it again before
  // the last one finished" — a burst of writes (e.g. the AI entering 200
  // prices) used to leave the page blank between each refetch.
  // `keepPreviousData` keeps showing the last real result while a new one
  // is on its way (useLiveUpdates.ts debounces the refetches themselves).
  const needed = useQuery({
    queryKey: ['overview', 'needed-attention', tenantId, effectiveStoreId ?? ALL_STORES],
    queryFn: () => getNeededAttention(tenantId, effectiveStoreId),
    enabled: !stillOnboarding,
    placeholderData: keepPreviousData,
  })
  // Combos (dish_components) are excluded from the dish-cost table —
  // see DishCostTable's own comment.
  const comboIds = useQuery({
    queryKey: ['overview', 'combo-dishes', tenantId],
    queryFn: async () => new Set((await listEntities(tenantId, 'dish_component', { limit: 200 })).rows.map((row) => row.dishId as string)),
    enabled: !stillOnboarding,
    placeholderData: keepPreviousData,
  })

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
        <div className="ok-page">
          <SystemWarning />
          <NeedsYourOkSection />
          {needed.data && <DishCostTable rows={needed.data.dishCosts} comboIds={comboIds.data ?? new Set()} />}
          {needed.data && <GapsList gaps={needed.data.gaps} />}
          {hasOrders.data && <SalesSection storeId={effectiveStoreId} unmatchedOrderLines={needed.data?.unmatchedOrderLines ?? 0} />}
        </div>
      )}
    </section>
  )
}
