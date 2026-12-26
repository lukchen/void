import { useLocale } from '../i18n/LocaleContext.js'
import type { TranslationKey } from '../i18n/translations.js'

// Items 3.11-3.16 fill these pages in; 3.10 is only the shell and nav.
export function StubPage({ titleKey }: { titleKey: TranslationKey }) {
  const { t } = useLocale()
  return (
    <section>
      <h1>{t(titleKey)}</h1>
      <p>{t('page.comingSoon')}</p>
    </section>
  )
}
