import { useState, type FormEvent } from 'react'
import { useAuth, type LoginErrorKind } from '../auth/AuthContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import type { TranslationKey } from '../i18n/translations.js'
import { LanguageSwitch } from '../components/Switchers.js'

const ERROR_KEYS: Record<LoginErrorKind, TranslationKey> = {
  invalid: 'login.error.invalid',
  rateLimited: 'login.error.rateLimited',
  generic: 'login.error.generic',
}

export function LoginPage() {
  const { login, loginError, isLoggingIn } = useAuth()
  const { t } = useLocale()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    login(email, password).catch(() => {
      // loginError (from AuthContext) already reflects what went wrong.
    })
  }

  return (
    <div className="login-page">
      <div className="login-language">
        <LanguageSwitch />
      </div>
      <form className="login-form" onSubmit={handleSubmit}>
        <h1>{t('login.title')}</h1>
        <label>
          {t('login.email')}
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </label>
        <label>
          {t('login.password')}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {loginError && <p className="login-error">{t(ERROR_KEYS[loginError])}</p>}
        <button type="submit" disabled={isLoggingIn}>
          {isLoggingIn ? t('login.submitting') : t('login.submit')}
        </button>
      </form>
    </div>
  )
}
