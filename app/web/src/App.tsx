import { useAuth } from './auth/AuthContext.js'
import { BusinessStoreProvider } from './business/BusinessStoreContext.js'
import { NavShell } from './components/NavShell.js'
import { useLocale } from './i18n/LocaleContext.js'
import { DataPage } from './pages/DataPage.js'
import { LoginPage } from './pages/LoginPage.js'
import { OverviewPage } from './pages/OverviewPage.js'
import { PendingPage } from './pages/PendingPage.js'
import { SettingsPage } from './pages/SettingsPage.js'
import { StubPage } from './pages/StubPage.js'
import { useRouter } from './router/Router.js'

function PageContent() {
  const { page } = useRouter()
  switch (page) {
    case 'overview':
      return <OverviewPage />
    case 'pending':
      return <PendingPage />
    case 'data':
      return <DataPage />
    case 'import':
      return <StubPage titleKey="nav.import" />
    case 'settings':
      return <SettingsPage />
  }
}

export function App() {
  const { session, isLoading } = useAuth()
  const { t } = useLocale()

  if (isLoading) return <p className="app-loading">{t('app.loading')}</p>
  if (!session) return <LoginPage />

  return (
    <BusinessStoreProvider>
      <NavShell>
        <PageContent />
      </NavShell>
    </BusinessStoreProvider>
  )
}
