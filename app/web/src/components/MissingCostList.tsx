import type { MissingCostInput } from '../api/client.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { useRouter } from '../router/Router.js'

// Everything that keeps a cost from being complete, each linked to the
// page that fixes it (items 3.20, 3.31).
export function MissingCostList({ missing }: { missing: MissingCostInput[] }) {
  const { t } = useLocale()
  const { navigate, setParams } = useRouter()
  return (
    <ul>
      {missing.map((item, i) => (
        <li key={`${item.kind}-${item.id}-${i}`}>
          <button
            type="button"
            onClick={() => {
              setParams((p) => {
                p.set('type', item.entityTypeKey)
                p.set('id', item.id)
              })
              navigate('data')
            }}
          >
            {item.name}
          </button>{' '}
          {item.kind === 'recipe' && t('cost.missing.recipe')}
          {(item.kind === 'choice' || item.kind === 'swap' || item.kind === 'option_amount' || item.kind === 'option_price' || item.kind === 'dish_price') && t(`cost.missing.${item.kind}`)}
          {item.kind === 'quote' && t('cost.missing.quote')}
          {item.kind === 'conversion' && `${t('cost.missing.conversion')} ${item.fromUnit} → ${item.toUnit}`}
          {item.kind === 'amount' && `${t('cost.missing.amount')} (${item.note})`}
        </li>
      ))}
    </ul>
  )
}
