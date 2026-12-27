import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { type DishChoice, getDishCost, listEntities, readEntityRow, updateEntityRow, type EntityTypeDef } from '../../api/client.js'
import { EntityForm } from '../../components/EntityForm.js'
import { DishAllergens } from '../../components/DishAllergens.js'
import { DishOptions } from '../../components/DishOptions.js'
import { MissingCostList } from '../../components/MissingCostList.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { useRouter } from '../../router/Router.js'
import { ChangeHistory } from '../PendingPage.js'
import { ProvenancePanel, toCamel, toPatchShape } from './shared.js'

// Item 3.14's purpose-made Dish layout: "recipe, price per channel,
// current cost broken down line by line" (item 2.4) on top of the
// generic name/price fields. "A dish whose cost cannot be computed must
// say which ingredient has no quote".
export function DishDetail({ entityType, id }: { entityType: EntityTypeDef; id: string }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const { setParams } = useRouter()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  // Cost, price and allergens are all shown for this choice (item 3.37).
  const [choices, setChoices] = useState<DishChoice[]>([])

  const rowQuery = useQuery({
    queryKey: ['entity-row', tenantId, 'dish', id],
    queryFn: () => readEntityRow(tenantId, 'dish', id),
  })
  const pricesQuery = useQuery({
    queryKey: ['entities', tenantId, 'dish_price', { dish_id: id }],
    queryFn: () => listEntities(tenantId, 'dish_price', { filters: { dish_id: id }, limit: 200 }),
  })
  const channelsQuery = useQuery({
    queryKey: ['entities', tenantId, 'channel', 'all'],
    queryFn: () => listEntities(tenantId, 'channel', { limit: 200 }),
  })
  const recipesQuery = useQuery({
    queryKey: ['entities', tenantId, 'recipe', 'all'],
    queryFn: () => listEntities(tenantId, 'recipe', { limit: 200 }),
  })
  const channelNames = new Map((channelsQuery.data?.rows ?? []).map((c) => [String(c.id), String(c.nameZh || c.nameEn || c.id)]))
  const recipeNames = new Map((recipesQuery.data?.rows ?? []).map((r) => [String(r.id), String(r.nameZh || r.nameEn || r.id)]))

  const costQuery = useQuery({
    queryKey: ['dish-cost', tenantId, id, choices],
    queryFn: () => getDishCost(tenantId, id, choices),
    placeholderData: keepPreviousData,
    retry: false,
  })

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => updateEntityRow(tenantId, 'dish', id, patch),
    onSuccess: async () => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['entity-row', tenantId, 'dish', id] })
      await queryClient.invalidateQueries({ queryKey: ['entities', tenantId, 'dish'] })
      await queryClient.invalidateQueries({ queryKey: ['dish-cost', tenantId, id] })
      await queryClient.invalidateQueries({ queryKey: ['dish-allergens', tenantId, id] })
      await queryClient.invalidateQueries({ queryKey: ['dish-price', tenantId, id] })
    },
    onError: (e: Error) => setError(e.message),
  })

  if (rowQuery.isPending) return <p>{t('common.loading')}</p>
  if (!rowQuery.data) return <p>{t('data.row.notFound')}</p>
  const row = rowQuery.data
  const recipeId = row[toCamel('recipe_id')] as string | null
  const ingredientId = row[toCamel('ingredient_id')] as string | null
  const prices = pricesQuery.data?.rows ?? []

  return (
    <div className="data-detail">
      <EntityForm
        entityType={entityType}
        initialValues={toPatchShape(row, entityType.fields)}
        onSubmit={(patch) => updateMutation.mutate(patch)}
        submitting={updateMutation.isPending}
        error={error}
      />

      <section className="data-detail-section">
        <h3>{t('data.dish.recipe')}</h3>
        {recipeId ? (
          <button
            type="button"
            onClick={() =>
              setParams((p) => {
                p.set('type', 'recipe')
                p.set('id', recipeId)
              })
            }
          >
            {recipeNames.get(recipeId) ?? recipeId}
          </button>
        ) : ingredientId ? (
          <button
            type="button"
            onClick={() =>
              setParams((p) => {
                p.set('type', 'ingredient')
                p.set('id', ingredientId)
              })
            }
          >
            {t('data.dish.soldAsIs')}
          </button>
        ) : (
          <p>{t('data.dish.noRecipe')}</p>
        )}
      </section>

      <section className="data-detail-section">
        <h3>{t('data.dish.prices')}</h3>
        {prices.length === 0 && <p>{t('data.noResults')}</p>}
        {prices.length > 0 && (
          <table className="settings-table">
            <thead>
              <tr>
                <th>{t('data.dish.channel')}</th>
                <th>{t('data.dish.price')}</th>
              </tr>
            </thead>
            <tbody>
              {prices.map((price) => {
                const channelId = price[toCamel('channel_id')] as string | null
                return (
                  <tr key={String(price.id)}>
                    <td>{channelId ? (channelNames.get(channelId) ?? channelId) : ''}</td>
                    <td>{String(price.price ?? '')}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </section>

      <DishOptions dishId={id} channels={channelsQuery.data?.rows ?? []} choices={choices} onChange={setChoices} />

      <section className="data-detail-section">
        <h3>{t('data.dish.cost')}</h3>
        {costQuery.isPending && <p>{t('common.loading')}</p>}
        {costQuery.isError && (
          <div className="settings-error">
            <p>{t('data.dish.costError')}</p>
            <p>{costQuery.error.message}</p>
          </div>
        )}
        {costQuery.data && (
          <>
            {/* "Say exactly what is missing and link to where to add it" (item 3.20). */}
            {!costQuery.data.complete && (
              <div className="settings-error">
                <p>{t(costQuery.data.costSoFar === null ? 'cost.unknownExplained' : 'cost.incompleteExplained')}</p>
                <MissingCostList missing={costQuery.data.missing} />
              </div>
            )}
            {costQuery.data.costSoFar !== null && (
              <p>
                {costQuery.data.complete ? t('data.dish.costTotal') : t('data.dish.costSoFar')}: {costQuery.data.costSoFar}
                {costQuery.data.portion && ` (${t('data.dish.costPortion')} ${costQuery.data.portion.quantity} ${costQuery.data.portion.unit})`}
              </p>
            )}
            {costQuery.data.lines.length > 0 && (
              <table className="settings-table">
                <thead>
                  <tr>
                    <th>{t('data.dish.costLine.ingredient')}</th>
                    <th>{t('data.dish.costLine.quantity')}</th>
                    <th>{t('data.dish.costLine.quote')}</th>
                    <th>{t('data.dish.costLine.lineCost')}</th>
                  </tr>
                </thead>
                <tbody>
                  {costQuery.data.lines.map((line, i) => (
                    <tr key={`${line.ingredientId}-${i}`}>
                      <td>{line.ingredientName}</td>
                      <td>
                        {line.quantity} {line.unit}
                      </td>
                      <td>
                        {line.quoteId ? `${line.pricePerUnit} / ${line.quoteUnit}` : t('data.dish.costLine.free')}
                      </td>
                      <td>{line.lineCost}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>

      <DishAllergens dishId={id} choices={choices} />

      <section className="data-detail-section">
        <h3>{t('data.row.provenance')}</h3>
        <ProvenancePanel provenanceId={row.provenanceId as string | null | undefined} />
      </section>

      <section className="data-detail-section">
        <h3>{t('data.row.history')}</h3>
        <ChangeHistory entityTypeKey="dish" rowId={id} />
      </section>
    </div>
  )
}
