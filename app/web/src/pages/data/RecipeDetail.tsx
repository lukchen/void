import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { listEntities, readEntityRow, scaleRecipe, updateEntityRow, type EntityTypeDef, type ScaledRecipe } from '../../api/client.js'
import { EntityForm } from '../../components/EntityForm.js'
import { MissingCostList } from '../../components/MissingCostList.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { ChangeHistory } from '../PendingPage.js'
import { ProvenancePanel, SourceCell, toCamel, toPatchShape } from './shared.js'

// Item 3.14's purpose-made Recipe layout: "its lines and sub-recipes,
// yield, a scale-to-quantity control" (item 2.3) on top of the generic
// name/yield fields.
export function RecipeDetail({ entityType, id }: { entityType: EntityTypeDef; id: string }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [scaleQuantity, setScaleQuantity] = useState('')
  const [scaleUnit, setScaleUnit] = useState('')
  const [scaleResult, setScaleResult] = useState<ScaledRecipe | null>(null)
  const [scaleError, setScaleError] = useState<string | null>(null)

  const rowQuery = useQuery({
    queryKey: ['entity-row', tenantId, 'recipe', id],
    queryFn: () => readEntityRow(tenantId, 'recipe', id),
  })
  const linesQuery = useQuery({
    queryKey: ['entities', tenantId, 'recipe_line', { recipe_id: id }],
    queryFn: () => listEntities(tenantId, 'recipe_line', { filters: { recipe_id: id }, limit: 200 }),
  })
  const ingredientsQuery = useQuery({
    queryKey: ['entities', tenantId, 'ingredient', 'all'],
    queryFn: () => listEntities(tenantId, 'ingredient', { limit: 200 }),
  })
  const recipesQuery = useQuery({
    queryKey: ['entities', tenantId, 'recipe', 'all'],
    queryFn: () => listEntities(tenantId, 'recipe', { limit: 200 }),
  })
  const ingredientNames = new Map((ingredientsQuery.data?.rows ?? []).map((i) => [String(i.id), String(i.nameZh || i.nameEn || i.id)]))
  const recipeNames = new Map((recipesQuery.data?.rows ?? []).map((r) => [String(r.id), String(r.nameZh || r.nameEn || r.id)]))

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => updateEntityRow(tenantId, 'recipe', id, patch),
    onSuccess: async () => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['entity-row', tenantId, 'recipe', id] })
      await queryClient.invalidateQueries({ queryKey: ['entities', tenantId, 'recipe'] })
    },
    onError: (e: Error) => setError(e.message),
  })

  const scaleMutation = useMutation({
    mutationFn: () => scaleRecipe(tenantId, id, scaleQuantity, scaleUnit),
    onSuccess: (scaled) => {
      setScaleError(null)
      setScaleResult(scaled)
    },
    onError: (e: Error) => {
      setScaleError(e.message)
      setScaleResult(null)
    },
  })

  if (rowQuery.isPending) return <p>{t('common.loading')}</p>
  if (!rowQuery.data) return <p>{t('data.row.notFound')}</p>
  const row = rowQuery.data
  const lines = linesQuery.data?.rows ?? []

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
        <h3>{t('data.recipe.lines')}</h3>
        {lines.length === 0 && <p>{t('data.noResults')}</p>}
        {lines.length > 0 && (
          <table className="settings-table">
            <thead>
              <tr>
                <th>{t('data.recipe.ingredient')}</th>
                <th>{t('data.recipe.quantity')}</th>
                <th>{t('data.row.provenance')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const ingredientId = line[toCamel('ingredient_id')] as string | null
                const subRecipeId = line[toCamel('sub_recipe_id')] as string | null
                const label = ingredientId
                  ? (ingredientNames.get(ingredientId) ?? ingredientId)
                  : `${t('data.recipe.subRecipe')}: ${subRecipeId ? (recipeNames.get(subRecipeId) ?? subRecipeId) : ''}`
                return (
                  <tr key={String(line.id)}>
                    <td>{label}</td>
                    <td>
                      {[line.quantity, line.unit, line.quantityNote].filter(Boolean).join(' ')}
                    </td>
                    <td>
                      <SourceCell provenanceId={line.provenanceId as string | null | undefined} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="data-detail-section">
        <h3>{t('data.recipe.scaleTitle')}</h3>
        <form
          className="data-scale-form"
          onSubmit={(e) => {
            e.preventDefault()
            scaleMutation.mutate()
          }}
        >
          <label>
            {t('data.recipe.scaleQuantity')}
            <input required value={scaleQuantity} onChange={(e) => setScaleQuantity(e.target.value)} />
          </label>
          <label>
            {t('data.recipe.scaleUnit')}
            <input required value={scaleUnit} onChange={(e) => setScaleUnit(e.target.value)} />
          </label>
          <button type="submit" disabled={scaleMutation.isPending}>
            {t('data.recipe.scaleButton')}
          </button>
        </form>
        {scaleError && <div className="settings-error">{scaleError}</div>}
        {scaleResult && scaleResult.missing.length > 0 && (
          <div className="settings-error">
            <p>{t('data.recipe.scaleMissing')}</p>
            <MissingCostList missing={scaleResult.missing} />
          </div>
        )}
        {scaleResult && (
          <table className="settings-table">
            <thead>
              <tr>
                <th>{t('data.recipe.ingredient')}</th>
                <th>{t('data.recipe.quantity')}</th>
              </tr>
            </thead>
            <tbody>
              {scaleResult.lines.map((line, i) => (
                <tr key={`${line.ingredientId}-${i}`}>
                  <td>{ingredientNames.get(line.ingredientId) ?? line.ingredientId}</td>
                  <td>
                    {line.quantity} {line.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="data-detail-section">
        <h3>{t('data.row.provenance')}</h3>
        <ProvenancePanel provenanceId={row.provenanceId as string | null | undefined} />
      </section>

      <section className="data-detail-section">
        <h3>{t('data.row.history')}</h3>
        <ChangeHistory entityTypeKey="recipe" rowId={id} />
      </section>
    </div>
  )
}
