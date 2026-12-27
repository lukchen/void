import { useAuth } from './auth/AuthContext.js'
import { BusinessStoreProvider } from './business/BusinessStoreContext.js'
import { NavShell } from './components/NavShell.js'
import { StartupOffer } from './components/Startup.js'
import { useLocale } from './i18n/LocaleContext.js'
import { DataPage } from './pages/DataPage.js'
import { ImportPage } from './pages/ImportPage.js'
import { LoginPage } from './pages/LoginPage.js'
import { OverviewPage } from './pages/OverviewPage.js'
import { PendingPage } from './pages/PendingPage.js'
import { SettingsPage } from './pages/SettingsPage.js'
import { SetupPage } from './pages/SetupPage.js'
import { useRouter } from './router/Router.js'

function PageContent() {
  const { page } = useRouter()
  switch (page) {
    case 'overview':
      return (
        <>
          <StartupOffer />
          <OverviewPage />
        </>
      )
    case 'pending':
      return <PendingPage />
    case 'data':
      return <DataPage />
    case 'import':
      return <ImportPage />
    case 'settings':
      return <SettingsPage />
  }
}

export function App() {
  const { session, isLoading, localMode } = useAuth()
  const { t } = useLocale()

  if (isLoading) return <p className="app-loading">{t('app.loading')}</p>
  // Item 3.18: "no login in local mode" — local-mode-or-not is a static
  // server property, not a per-session choice, so there's no toggle
  // between these two any more: `GET /auth/me` already resolves the local
  // owner automatically once setup has run, so !session in local mode can
  // only mean "setup hasn't happened yet".
  if (!session) return localMode ? <SetupPage /> : <LoginPage />

  return (
    <BusinessStoreProvider>
      <NavShell>
        <PageContent />
      </NavShell>
    </BusinessStoreProvider>
  )
}
