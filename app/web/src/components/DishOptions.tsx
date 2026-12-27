import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { type DishChoice, getDishOptions, getDishPrice, type OfferedGroup } from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { displayMoney } from '../money.js'
import { MissingCostList } from './MissingCostList.js'
import { rowLabel } from './RefSelect.js'

// Item 3.37: what can be chosen on a dish or combo, what each option costs
// and sells at, and the price of the choice made here. The page shows cost
// and allergens for the same choice.
export function DishOptions({
  dishId,
  channels,
  choices,
  onChange,
}: {
  dishId: string
  channels: Array<Record<string, unknown>>
  choices: DishChoice[]
  onChange: (choices: DishChoice[]) => void
}) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const [channelId, setChannelId] = useState('')
  const { data: groups } = useQuery({
    queryKey: ['dish-options', tenantId, dishId, channelId],
    queryFn: () => getDishOptions(tenantId, dishId, channelId || undefined),
    placeholderData: keepPreviousData,
  })
  const { data: price } = useQuery({
    queryKey: ['dish-price', tenantId, dishId, choices, channelId],
    queryFn: () => getDishPrice(tenantId, dishId, choices, channelId || undefined),
    placeholderData: keepPreviousData,
    retry: false,
  })

  const isOf = (group: OfferedGroup) => (choice: DishChoice) => (choice.componentId ?? null) === group.componentId && group.options.some((option) => option.id === choice.optionId)
  const taken = (group: OfferedGroup, optionId: string) => {
    const chosen = choices.filter(isOf(group))
    // Until something is chosen, a required group stands at its default.
    if (chosen.length === 0 && group.min > 0) {
      const defaults = group.options.filter((option) => option.isDefault && !option.paused)
      if (!defaults.some((option) => option.id === optionId)) return 0
      return defaults.length === 1 ? group.min : 1
    }
    return chosen.find((choice) => choice.optionId === optionId)?.quantity ?? 0
  }
  const single = (group: OfferedGroup) => group.min === 1 && group.max === 1
  const replaceGroup = (group: OfferedGroup, quantities: Map<string, number>) =>
    onChange([
      ...choices.filter((choice) => !isOf(group)(choice)),
      ...[...quantities].filter(([, quantity]) => quantity > 0).map(([optionId, quantity]) => ({ optionId, quantity, componentId: group.componentId })),
    ])
  const setQuantity = (group: OfferedGroup, optionId: string, quantity: number) => {
    if (single(group)) return replaceGroup(group, new Map([[optionId, 1]]))
    const next = new Map(group.options.map((option) => [option.id, taken(group, option.id)]))
    next.set(optionId, quantity)
    // A group that must have a set number swaps: one more coke is one less
    // sprite, so every step in between is a choice that is allowed.
    const count = () => [...next.values()].reduce((sum, value) => sum + value, 0)
    const others = group.options.filter((option) => option.id !== optionId && !option.paused)
    while (group.max !== null && count() > group.max) {
      const other = others.find((option) => next.get(option.id)! > 0)
      if (other) next.set(other.id, next.get(other.id)! - 1)
      else next.set(optionId, next.get(optionId)! - 1)
    }
    while (count() < group.min) {
      const other = others.find((option) => group.allowRepeat || next.get(option.id) === 0)
      if (!other) return
      next.set(other.id, next.get(other.id)! + 1)
    }
    replaceGroup(group, next)
  }

  if (!groups || groups.length === 0) return null
  return (
    <section className="data-detail-section">
      <h3>{t('options.title')}</h3>
      <p>{t('options.explained')}</p>
      <label>
        {t('options.channel')}{' '}
        <select value={channelId} onChange={(e) => setChannelId(e.target.value)}>
          <option value="">{t('options.anyChannel')}</option>
          {channels.map((channel) => (
            <option key={String(channel.id)} value={String(channel.id)}>
              {rowLabel(channel)}
            </option>
          ))}
        </select>
      </label>
      {price &&
        (price.complete ? (
          <p>
            <strong>
              {t('options.total')}: {displayMoney(price.totalPrice!)}
            </strong>
          </p>
        ) : (
          <div className="settings-error">
            <p>{t('options.totalMissing')}</p>
            <MissingCostList missing={price.missing} />
          </div>
        ))}
      <div className="data-table-wrap">
        <table className="settings-table">
          <thead>
            <tr>
              <th>{t('options.option')}</th>
              <th>{t('options.extraCost')}</th>
              <th>{t('options.extraPrice')}</th>
            </tr>
          </thead>
          {groups.map((group) => {
            const key = `${group.componentId ?? ''}-${group.id}`
            return (
              <tbody key={key}>
                <tr>
                  <th colSpan={3}>
                    {group.dish && `${group.dish} · `}
                    {group.name} ({group.min > 0 ? `${t('options.required')} ${group.min}` : t('options.optional')})
                  </th>
                </tr>
                {group.options.map((option) => {
                  const quantity = taken(group, option.id)
                  return (
                    <tr key={option.id}>
                      <td>
                        <label className="dish-option">
                          {group.allowRepeat ? (
                            <input
                              type="number"
                              min={0}
                              max={group.max ?? undefined}
                              value={quantity}
                              disabled={option.paused}
                              onChange={(e) => setQuantity(group, option.id, Math.max(0, Math.trunc(Number(e.target.value))))}
                            />
                          ) : (
                            <input
                              type={single(group) ? 'radio' : 'checkbox'}
                              name={key}
                              checked={quantity > 0}
                              disabled={option.paused}
                              onChange={(e) => setQuantity(group, option.id, e.target.checked ? 1 : 0)}
                            />
                          )}{' '}
                          {option.name}
                          {option.isDefault && ` (${t('options.default')})`}
                          {option.paused && ` (${t('options.paused')})`}
                        </label>
                      </td>
                      <td>
                        {option.extraCost !== null ? displayMoney(option.extraCost) : t('options.unknown')}
                        {option.missing.length > 0 && <MissingCostList missing={option.missing} />}
                      </td>
                      <td>{option.extraPrice !== null ? displayMoney(option.extraPrice) : t('options.unknown')}</td>
                    </tr>
                  )
                })}
              </tbody>
            )
          })}
        </table>
      </div>
      {choices.length > 0 && (
        <button type="button" onClick={() => onChange([])}>
          {t('options.reset')}
        </button>
      )}
    </section>
  )
}
