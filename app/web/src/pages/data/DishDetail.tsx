import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError, getDishCost, listEntities, readEntityRow, updateEntityRow, type EntityTypeDef } from '../../api/client.js'
import { EntityForm } from '../../components/EntityForm.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { useRouter } from '../../router/Router.js'
import { ChangeHistory } from '../PendingPage.js'
import { ProvenancePanel, toCamel, toPatchShape } from './shared.js'

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

// Item 3.14's purpose-made Dish layout: "recipe, price per channel,
// current cost broken down line by line" (item 2.4) on top of the
// generic name/price fields. "A dish whose cost cannot be computed must
// say which ingredient has no quote" — CostAggregationError already
// names the ingredient id; this resolves it to a name when it can.
export function DishDetail({ entityType, id }: { entityType: EntityTypeDef; id: string }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const { setParams } = useRouter()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)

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
  const ingredientsQuery = useQuery({
    queryKey: ['entities', tenantId, 'ingredient', 'all'],
    queryFn: () => listEntities(tenantId, 'ingredient', { limit: 200 }),
  })
  const recipesQuery = useQuery({
    queryKey: ['entities', tenantId, 'recipe', 'all'],
    queryFn: () => listEntities(tenantId, 'recipe', { limit: 200 }),
  })
  const channelNames = new Map((channelsQuery.data?.rows ?? []).map((c) => [String(c.id), String(c.nameZh || c.nameEn || c.id)]))
  const ingredientNames = new Map((ingredientsQuery.data?.rows ?? []).map((i) => [String(i.id), String(i.nameZh || i.nameEn || i.id)]))
  const recipeNames = new Map((recipesQuery.data?.rows ?? []).map((r) => [String(r.id), String(r.nameZh || r.nameEn || r.id)]))

  const costQuery = useQuery({
    queryKey: ['dish-cost', tenantId, id],
    queryFn: () => getDishCost(tenantId, id),
    retry: false,
  })

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => updateEntityRow(tenantId, 'dish', id, patch),
    onSuccess: async () => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['entity-row', tenantId, 'dish', id] })
      await queryClient.invalidateQueries({ queryKey: ['entities', tenantId, 'dish'] })
      await queryClient.invalidateQueries({ queryKey: ['dish-cost', tenantId, id] })
    },
    onError: (e: Error) => setError(e.message),
  })

  if (rowQuery.isPending) return <p>{t('common.loading')}</p>
  if (!rowQuery.data) return <p>{t('data.row.notFound')}</p>
  const row = rowQuery.data
  const recipeId = row[toCamel('recipe_id')] as string | null
  const prices = pricesQuery.data?.rows ?? []

  // "Say exactly what is missing and link to where to add it" (item 3.20):
  // both CostAggregationError ("no preferred quote for ingredient <id>")
  // and UnitConversionError ("no conversion path from X to Y for
  // ingredient <id>") already name the exact missing piece in their
  // message, with the ingredient's id embedded in it — this resolves that
  // id to a name and a link to the one place to fix it (the ingredient's
  // own page, where both quotes and 3.20's new unit-conversion/yield
  // sections live), rather than leaving the human to go find it.
  const costErrorMessage = (): string => {
    if (!(costQuery.error instanceof ApiError)) return costQuery.error instanceof Error ? costQuery.error.message : String(costQuery.error)
    return costQuery.error.message
  }
  const costErrorIngredientId = (): string | null => {
    if (!(costQuery.error instanceof ApiError)) return null
    return UUID_PATTERN.exec(costQuery.error.message)?.[0] ?? null
  }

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

      <section className="data-detail-section">
        <h3>{t('data.dish.cost')}</h3>
        {costQuery.isPending && <p>{t('common.loading')}</p>}
        {costQuery.isError && (
          <div className="settings-error">
            <p>{t('data.dish.costError')}</p>
            <p>{costErrorMessage()}</p>
            {costErrorIngredientId() ? (
              <p className="data-cost-hint">
                {t('data.dish.costErrorHint')}:{' '}
                <button
                  type="button"
                  onClick={() => {
                    const ingredientId = costErrorIngredientId()
                    if (!ingredientId) return
                    setParams((p) => {
                      p.set('type', 'ingredient')
                      p.set('id', ingredientId)
                    })
                  }}
                >
                  {ingredientNames.get(costErrorIngredientId() ?? '') ?? costErrorIngredientId()}
                </button>
              </p>
            ) : (
              <p className="data-cost-hint">{t('data.dish.costErrorHint')}</p>
            )}
          </div>
        )}
        {costQuery.data && (
          <>
            <p>
              {t('data.dish.costTotal')}: {costQuery.data.totalCost} ({t('data.dish.costPortion')} {costQuery.data.portion.quantity}{' '}
              {costQuery.data.portion.unit})
            </p>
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
                    <td>{ingredientNames.get(line.ingredientId) ?? line.ingredientId}</td>
                    <td>
                      {line.quantity} {line.unit}
                    </td>
                    <td>
                      {line.pricePerUnit} / {line.quoteUnit}
                    </td>
                    <td>{line.lineCost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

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
