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

// Item 3.24: the picker used to list every registered entity type
// flatly, catalog plumbing and child rows included — an owner had to
// scan past `feature`/`view`/`trigger`/`unit_conversion`/... to find
// `ingredient` or `dish`. This is a blacklist, not a whitelist: an entity
// type not named here (including one a future stage or a user's own AI
// registers at runtime) defaults to the visible list, same "no frontend
// change needed" guarantee the picker already had.
const ADVANCED_ENTITY_TYPES = new Set([
  // Block/engine definitions (rule 10) — not business data.
  'feature',
  'view',
  'trigger',
  'output',
  'entity_alias',
  'unit_conversion',
  'yield_ratio',
  // System bookkeeping — browsed via the Import page (3.16), not here.
  'raw_file',
  'provenance',
  // Child rows of a parent record, normally reached through it (a
  // recipe's lines, a dish's price history, an order's lines), not
  // browsed as their own flat list.
  'recipe_line',
  'dish_price',
  'order_line',
  'order_line_option',
  'option_change',
  'option_price',
  'dish_option_group',
  'dish_component',
])

function EntityTypePicker({ entityTypes, onSelect }: { entityTypes: EntityTypeDef[]; onSelect: (key: string) => void }) {
  const { t, locale } = useLocale()
  const [showAdvanced, setShowAdvanced] = useState(false)
  const common = entityTypes.filter((e) => !ADVANCED_ENTITY_TYPES.has(e.key))
  const advanced = entityTypes.filter((e) => ADVANCED_ENTITY_TYPES.has(e.key))

  const renderList = (types: EntityTypeDef[]) => (
    <ul className="data-picker-list">
      {types.map((entityType) => (
        <li key={entityType.key}>
          <button type="button" onClick={() => onSelect(entityType.key)}>
            {localized(entityType.name, locale)}
          </button>
        </li>
      ))}
    </ul>
  )

  return (
    <section className="data-picker">
      <h1>{t('data.pickType')}</h1>
      {renderList(common)}
      {advanced.length > 0 && (
        <div className="data-picker-advanced">
          <button type="button" className="data-picker-advanced-toggle" onClick={() => setShowAdvanced((v) => !v)}>
            {showAdvanced ? t('data.advanced.hide') : t('data.advanced.show')}
          </button>
          {showAdvanced && renderList(advanced)}
        </div>
      )}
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
