import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { readEntityRow, updateEntityRow, type EntityTypeDef } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { ChangeHistory } from '../PendingPage.js'
import { EntityForm } from '../../components/EntityForm.js'
import { ProvenancePanel, toPatchShape } from './shared.js'

// Item 3.14's fallback detail view — every entity type the catalog knows
// about gets one of these with no code change (rules 3, 10); Ingredient,
// Recipe and Dish get a purpose-made layout instead (see their own
// files), everything else (including an entity type registered at
// runtime after this app was built) lands here.
export function GenericDetail({ entityType, id }: { entityType: EntityTypeDef; id: string }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)

  const rowQuery = useQuery({
    queryKey: ['entity-row', tenantId, entityType.key, id],
    queryFn: () => readEntityRow(tenantId, entityType.key, id),
  })

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => updateEntityRow(tenantId, entityType.key, id, patch),
    onSuccess: async () => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['entity-row', tenantId, entityType.key, id] })
      await queryClient.invalidateQueries({ queryKey: ['entities', tenantId, entityType.key] })
    },
    onError: (e: Error) => setError(e.message),
  })

  if (rowQuery.isPending) return <p>{t('common.loading')}</p>
  if (!rowQuery.data) return <p>{t('data.row.notFound')}</p>

  const row = rowQuery.data
  const hasProvenanceField = entityType.fields.some((f) => f.key === 'provenance_id')

  return (
    <div className="data-detail">
      <EntityForm
        entityType={entityType}
        initialValues={toPatchShape(row, entityType.fields)}
        onSubmit={(patch) => updateMutation.mutate(patch)}
        submitting={updateMutation.isPending}
        error={error}
      />

      {hasProvenanceField && (
        <section className="data-detail-section">
          <h3>{t('data.row.provenance')}</h3>
          <ProvenancePanel provenanceId={row.provenanceId as string | null | undefined} />
        </section>
      )}

      <section className="data-detail-section">
        <h3>{t('data.row.history')}</h3>
        <ChangeHistory entityTypeKey={entityType.key} rowId={id} />
      </section>
    </div>
  )
}
