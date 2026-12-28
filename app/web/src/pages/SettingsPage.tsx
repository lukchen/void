import { useAuth } from '../auth/AuthContext.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { BusinessSection } from './settings/BusinessSection.js'
import { ConnectAiSection } from './settings/ConnectAiSection.js'
import { DeveloperDetailsSection } from './settings/DeveloperDetailsSection.js'
import { StartupSection } from '../components/Startup.js'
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
  // Item 3.25: local mode (3.18/3.19) resolves every request to the one
  // local owner regardless of session — there's no real access control
  // to configure, so a Members section that invites people by
  // email/password implies a login system that was deliberately
  // removed. Hidden, not disabled: it would do nothing here anyway.
  const { localMode } = useAuth()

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
      {!localMode && <MembersSection />}
      <ConnectAiSection />
      <StartupSection />
      <DeveloperDetailsSection />
    </section>
  )
}
