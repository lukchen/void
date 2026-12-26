import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import * as api from '../api/client.js'
import { isLocale, translate, type Locale, type TranslationKey } from './translations.js'

interface LocaleContextValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  t: (key: TranslationKey) => string
}

const LocaleContext = createContext<LocaleContextValue | null>(null)

const STORAGE_KEY = 'void.locale'

function detectInitialLocale(): Locale {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored && isLocale(stored)) return stored
  const browser = navigator.language.slice(0, 2)
  return isLocale(browser) ? browser : 'zh'
}

// Item 3.10: "remembered per user" — once signed in, LocaleProvider is
// re-seeded from the server (App.tsx passes `initialLocale` from
// `/auth/me`/login's response) rather than this localStorage guess, and
// every change after that calls POST /me/locale so it follows the user
// to their next device too. Before login (or if the request fails),
// localStorage keeps the choice stable across reloads on this browser.
export function LocaleProvider({ initialLocale, children }: { initialLocale?: Locale; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? detectInitialLocale())

  // Re-seed once the server tells us the signed-in user's own choice —
  // it may differ from this browser's localStorage guess (a new device,
  // or someone else's earlier choice on a shared one).
  useEffect(() => {
    if (initialLocale) setLocaleState(initialLocale)
  }, [initialLocale])

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next)
    localStorage.setItem(STORAGE_KEY, next)
    api.setLocale(next).catch(() => {
      // Session-less (not logged in yet) or offline — the local choice
      // still applies for this browser; it just won't follow the user
      // anywhere else until a later change succeeds.
    })
  }, [])

  const value = useMemo<LocaleContextValue>(
    () => ({ locale, setLocale, t: (key) => translate(locale, key) }),
    [locale, setLocale],
  )

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext)
  if (!value) throw new Error('useLocale must be used within a LocaleProvider')
  return value
}
