import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import { useAuth, AuthProvider } from './auth/AuthContext.js'
import { LocaleProvider } from './i18n/LocaleContext.js'
import { isLocale } from './i18n/translations.js'
import { RouterProvider } from './router/Router.js'
import './styles.css'

const queryClient = new QueryClient()

// Item 3.10: "Language switch... remembered per user" — once the
// session is known (from GET /auth/me or a fresh login), LocaleProvider
// is re-seeded with that user's own stored choice instead of this
// browser's local guess. Split out so AuthProvider sits above it and
// useAuth() can be called here.
function LocaleRoot() {
  const { session } = useAuth()
  const initialLocale = session && isLocale(session.user.locale) ? session.user.locale : undefined
  return (
    <LocaleProvider initialLocale={initialLocale}>
      <App />
    </LocaleProvider>
  )
}

function Root() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider>
        <AuthProvider>
          <LocaleRoot />
        </AuthProvider>
      </RouterProvider>
    </QueryClientProvider>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('missing #root element')

createRoot(container).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
