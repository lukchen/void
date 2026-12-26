import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { createEntityRow, listEntityTypeDefs, type EntityTypeDef } from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { EntityForm } from '../components/EntityForm.js'
import { EntityTable } from '../components/EntityTable.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { useRouter } from '../router/Router.js'
import { DishDetail } from './data/DishDetail.js'
import { GenericDetail } from './data/GenericDetail.js'
import { IngredientDetail } from './data/IngredientDetail.js'
import { RecipeDetail } from './data/RecipeDetail.js'
import { localized } from './data/shared.js'

// Entity types with a purpose-made layout (2.4/2.3/2.8's own pages) —
// every other entity type, including one registered at runtime with no
// frontend code change at all, falls through to GenericDetail.
const CUSTOM_DETAILS: Record<string, (props: { entityType: EntityTypeDef; id: string }) => JSX.Element> = {
  ingredient: IngredientDetail,
  recipe: RecipeDetail,
  dish: DishDetail,
}

function EntityTypePicker({ entityTypes, onSelect }: { entityTypes: EntityTypeDef[]; onSelect: (key: string) => void }) {
  const { t, locale } = useLocale()
  return (
    <section className="data-picker">
      <h1>{t('data.pickType')}</h1>
      <ul className="data-picker-list">
        {entityTypes.map((entityType) => (
          <li key={entityType.key}>
            <button type="button" onClick={() => onSelect(entityType.key)}>
              {localized(entityType.name, locale)}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function CreateForm({ entityType, onDone, onCancel }: { entityType: EntityTypeDef; onDone: () => void; onCancel: () => void }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)

  const createMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => createEntityRow(tenantId, entityType.key, patch),
    onSuccess: async () => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['entities', tenantId, entityType.key] })
      onDone()
    },
    onError: (e: Error) => setError(e.message),
  })

  return (
    <section className="data-detail">
      <h2>{t('data.create.title')}</h2>
      <EntityForm
        entityType={entityType}
        onSubmit={(patch) => createMutation.mutate(patch)}
        onCancel={onCancel}
        submitting={createMutation.isPending}
        error={error}
      />
    </section>
  )
}

// Item 3.14: "browse and edit data". Entity-type/record selection lives
// in query params (`type`, `id`, `mode`) on the existing fixed `data`
// page — no change to the router's path parsing (Router.tsx), same
// convention the business/store switchers already use.
export function DataPage() {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const { params, setParams } = useRouter()

  const entityTypesQuery = useQuery({
    queryKey: ['catalog-entity-types', tenantId],
    queryFn: () => listEntityTypeDefs(tenantId),
  })
  const entityTypes = entityTypesQuery.data ?? []

  const typeKey = params.get('type')
  const id = params.get('id')
  const mode = params.get('mode')
  const entityType = entityTypes.find((e) => e.key === typeKey)

  const selectType = (key: string) => setParams((p) => p.set('type', key))
  const clearType = () =>
    setParams((p) => {
      p.delete('type')
      p.delete('id')
      p.delete('mode')
    })
  const clearSelection = () =>
    setParams((p) => {
      p.delete('id')
      p.delete('mode')
    })

  if (entityTypesQuery.isPending) return <p>{t('common.loading')}</p>

  if (!typeKey || !entityType) return <EntityTypePicker entityTypes={entityTypes} onSelect={selectType} />

  const Detail = CUSTOM_DETAILS[entityType.key] ?? GenericDetail

  return (
    <section className="data-page">
      <button type="button" className="data-back" onClick={id || mode ? clearSelection : clearType}>
        ← {t('data.back')}
      </button>
      <h1>{localized(entityType.name, locale)}</h1>

      {id ? (
        <Detail entityType={entityType} id={id} />
      ) : mode === 'create' ? (
        <CreateForm entityType={entityType} onDone={clearSelection} onCancel={clearSelection} />
      ) : (
        <>
          <button type="button" onClick={() => setParams((p) => p.set('mode', 'create'))}>
            {t('data.addNew')}
          </button>
          <EntityTable entityType={entityType} onSelectRow={(rowId) => setParams((p) => p.set('id', rowId))} />
        </>
      )}
    </section>
  )
}
