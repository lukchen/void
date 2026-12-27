import type { ReactNode } from 'react'
import { useAuth } from '../auth/AuthContext.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLiveUpdates } from '../events/useLiveUpdates.js'
import { useNeedsYourOk } from '../pages/ok/shared.js'
import { useLocale } from '../i18n/LocaleContext.js'
import type { TranslationKey } from '../i18n/translations.js'
import { useRouter, type Page } from '../router/Router.js'
import { BusinessSwitcher, LanguageSwitch, StoreSwitcher } from './Switchers.js'

const NAV_ITEMS: { page: Page; labelKey: TranslationKey }[] = [
  { page: 'overview', labelKey: 'nav.overview' },
  { page: 'pending', labelKey: 'nav.pending' },
  { page: 'data', labelKey: 'nav.data' },
  { page: 'import', labelKey: 'nav.import' },
  { page: 'settings', labelKey: 'nav.settings' },
]

export function NavShell({ children }: { children: ReactNode }) {
  const { page, navigate } = useRouter()
  const { t } = useLocale()
  const { logout, localMode } = useAuth()
  const { tenantId } = useBusinessStore()
  const { live } = useLiveUpdates(tenantId)
  // Counts what there is to decide, as the page does (item 3.42).
  const pendingCount = useNeedsYourOk().data?.decisions.length ?? 0

  return (
    <div className="shell">
      {!live && <div className="shell-not-live">{t('nav.notLive')}</div>}
      <header className="shell-header">
        <div className="shell-brand">{t('app.title')}</div>
        <nav className="shell-nav" aria-label="primary">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.page}
              type="button"
              className={item.page === page ? 'nav-link nav-link-active' : 'nav-link'}
              onClick={() => navigate(item.page)}
            >
              {t(item.labelKey)}
              {item.page === 'pending' && pendingCount > 0 && <span className="nav-badge">{pendingCount}</span>}
            </button>
          ))}
        </nav>
        <div className="shell-switchers">
          <BusinessSwitcher />
          <StoreSwitcher />
          <LanguageSwitch />
          {/* Item 3.18: "no...sign-out button" in local mode — there's no
              login to sign out of, and logging out would just re-resolve
              straight back to the same local owner on the next request. */}
          {!localMode && (
            <button type="button" className="nav-link" onClick={() => void logout()}>
              {t('switcher.logout')}
            </button>
          )}
        </div>
      </header>
      <main className="shell-main">{children}</main>
    </div>
  )
}
