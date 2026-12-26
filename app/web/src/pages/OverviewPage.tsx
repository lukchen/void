import { useQueries } from '@tanstack/react-query'
import { hasAnyRows } from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { useRouter } from '../router/Router.js'
import type { TranslationKey } from '../i18n/translations.js'

// Item 3.11's first-run checklist. The real overview page is item 3.15
// (not built yet), so this is only the checklist, shown above the same
// "coming soon" placeholder the stub page uses for everything else.
//
// Each step's "done" state is a plain ">0 rows" check via the existing
// generic search_<entity> tools (rule 10) — good enough for a checklist
// even though search's 100-row cap (flagged in 3.14's backlog text)
// would matter for anything needing an exact count. Steps link into the
// Data page (`?entity=<key>`) even though that page is also still a stub
// (item 3.14) — once it reads that param, these links start doing
// something; until then they're an honest "go here next", not a dead
// end claiming functionality that isn't built yet.
const STEPS: { key: TranslationKey; entityTypeKey: string }[] = [
  { key: 'checklist.store', entityTypeKey: 'store' },
  { key: 'checklist.suppliersAndIngredients', entityTypeKey: 'supplier' },
  { key: 'checklist.quotes', entityTypeKey: 'quote' },
  { key: 'checklist.recipes', entityTypeKey: 'recipe' },
  { key: 'checklist.dishesAndPrices', entityTypeKey: 'dish' },
]

export function OverviewPage() {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const { navigate, setParams } = useRouter()

  const results = useQueries({
    queries: STEPS.map((step) => ({
      queryKey: ['checklist', tenantId, step.entityTypeKey],
      queryFn: () => hasAnyRows(tenantId, step.entityTypeKey),
    })),
  })

  const goTo = (entityTypeKey: string) => {
    setParams((p) => p.set('entity', entityTypeKey))
    navigate('data')
  }

  return (
    <section>
      <h1>{t('nav.overview')}</h1>
      <div className="checklist">
        <h2>{t('checklist.title')}</h2>
        <ul>
          {STEPS.map((step, i) => {
            const done = results[i]?.data ?? false
            return (
              <li key={step.entityTypeKey} className={done ? 'checklist-item-done' : 'checklist-item-todo'}>
                <button type="button" onClick={() => goTo(step.entityTypeKey)}>
                  {done ? '✓' : '○'} {t(step.key)}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      <p>{t('page.comingSoon')}</p>
    </section>
  )
}
