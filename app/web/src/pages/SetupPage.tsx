import { useState, type FormEvent } from 'react'
import { useAuth, type SetupErrorKind } from '../auth/AuthContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import type { TranslationKey } from '../i18n/translations.js'
import { LanguageSwitch } from '../components/Switchers.js'

const ERROR_KEYS: Record<SetupErrorKind, TranslationKey> = {
  alreadyDone: 'setup.error.alreadyDone',
  invalid: 'setup.error.invalid',
  generic: 'setup.error.generic',
}

// Item 3.18: "first run asks one question: the restaurant's name. First
// store defaults to 主店/Main store, timezone to the browser's, currency
// to USD; all editable later in Settings." None of this is a field —
// there's nothing to ask that the owner wouldn't just leave at the
// default anyway.
function browserTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

export function SetupPage() {
  const { setup, setupError, isSettingUp } = useAuth()
  const { t, locale } = useLocale()
  const [businessName, setBusinessName] = useState('')

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    setup({
      businessName,
      storeName: locale === 'zh' ? '主店' : 'Main store',
      timezone: browserTimezone(),
      defaultLanguage: locale,
    }).catch(() => {
      // setupError (from AuthContext) already reflects what went wrong.
    })
  }

  return (
    <div className="login-page">
      <div className="login-language">
        <LanguageSwitch />
      </div>
      <form className="login-form" onSubmit={handleSubmit}>
        <h1>{t('setup.title')}</h1>
        <label>
          {t('setup.businessName')}
          <input type="text" value={businessName} onChange={(e) => setBusinessName(e.target.value)} required autoFocus />
        </label>
        {setupError && <p className="login-error">{t(ERROR_KEYS[setupError])}</p>}
        <button type="submit" disabled={isSettingUp}>
          {isSettingUp ? t('setup.submitting') : t('setup.submit')}
        </button>
      </form>
    </div>
  )
}
