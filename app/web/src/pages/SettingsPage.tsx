import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { BusinessSection } from './settings/BusinessSection.js'
import { ConnectAiSection } from './settings/ConnectAiSection.js'
import { MembersSection } from './settings/MembersSection.js'
import { StoresSection } from './settings/StoresSection.js'

// Item 3.11: business/store/member management and the "Connect your
// AI" page. "A staff user cannot open these pages" (the acceptance
// text) — the API already enforces this (requireOwner, 403), but a
// staff user shouldn't even see the forms, so the whole page is gated
// here too.
export function SettingsPage() {
  const { t } = useLocale()
  const { role } = useBusinessStore()

  if (role !== 'owner') {
    return (
      <section>
        <h1>{t('nav.settings')}</h1>
        <p>{t('page.ownerOnly')}</p>
      </section>
    )
  }

  return (
    <section>
      <h1>{t('nav.settings')}</h1>
      <BusinessSection />
      <StoresSection />
      <MembersSection />
      <ConnectAiSection />
    </section>
  )
}
