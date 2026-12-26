import { ALL_STORES, useBusinessStore } from '../business/BusinessStoreContext.js'
import { useAuth } from '../auth/AuthContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import type { Locale } from '../i18n/translations.js'

// Item 3.10: "always visible" — rendered in the header regardless of
// page, even when there's only one business or store to pick from, so
// the current selection is never ambiguous.
export function BusinessSwitcher() {
  const { session } = useAuth()
  const { tenantId, setBusiness } = useBusinessStore()
  const { t } = useLocale()
  if (!session) return null

  return (
    <label className="switcher">
      <span className="switcher-label">{t('switcher.business')}</span>
      <select value={tenantId} onChange={(e) => setBusiness(e.target.value)}>
        {session.memberships.map((m) => (
          <option key={m.tenantId} value={m.tenantId}>
            {m.businessName}
          </option>
        ))}
      </select>
    </label>
  )
}

export function StoreSwitcher() {
  const { storeId, stores, setStore } = useBusinessStore()
  const { t } = useLocale()

  return (
    <label className="switcher">
      <span className="switcher-label">{t('switcher.store')}</span>
      <select value={storeId} onChange={(e) => setStore(e.target.value)}>
        <option value={ALL_STORES}>{t('switcher.allStores')}</option>
        {stores.map((store) => (
          <option key={store.id} value={store.id}>
            {store.name}
          </option>
        ))}
      </select>
    </label>
  )
}

export function LanguageSwitch() {
  const { locale, setLocale, t } = useLocale()

  return (
    <label className="switcher">
      <span className="switcher-label">{t('switcher.language')}</span>
      <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
        <option value="zh">中文</option>
        <option value="en">English</option>
      </select>
    </label>
  )
}
