import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type DishChoice, getDishAllergens } from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'

// Item 3.36: derived and stated allergens side by side, with any
// difference called out rather than resolved.
export function DishAllergens({ dishId, choices }: { dishId: string; choices: DishChoice[] }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const { data } = useQuery({ queryKey: ['dish-allergens', tenantId, dishId, choices], queryFn: () => getDishAllergens(tenantId, dishId, choices), placeholderData: keepPreviousData })
  if (!data) return null
  return (
    <section className="data-detail-section">
      <h3>{t('allergens.title')}</h3>
      {(data.onlyDerived.length > 0 || data.onlyStated.length > 0) && (
        <div className="settings-error">
          <p>{t('allergens.differ')}</p>
          <ul>
            {data.onlyDerived.length > 0 && <li>{`${t('allergens.onlyDerived')}: ${data.onlyDerived.join(', ')}`}</li>}
            {data.onlyStated.length > 0 && <li>{`${t('allergens.onlyStated')}: ${data.onlyStated.join(', ')}`}</li>}
          </ul>
        </div>
      )}
      <p>{t('allergens.derived')}</p>
      {!data.known && <p>{t('allergens.unknown')}</p>}
      {data.known && data.derived.length === 0 && <p>{t('allergens.noneEntered')}</p>}
      <ul>
        {data.derived.map((entry) => (
          <li key={entry.allergen}>
            {entry.allergen} — {entry.from.map((ingredient) => ingredient.name).join(', ')}
          </li>
        ))}
      </ul>
      <p>
        {t('allergens.stated')}: {data.stated.length > 0 ? data.stated.join(', ') : t('allergens.notStated')}
      </p>
      {data.options.length > 0 && (
        <>
          <p>{t('allergens.options')}</p>
          <ul>
            {data.options.map((option) => (
              <li key={`${option.componentId}-${option.optionId}`}>
                {option.name} — {option.allergens.join(', ')}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
