import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { listEntities, readEntityRow, updateEntityRow, type EntityTypeDef } from '../../api/client.js'
import { EntityForm } from '../../components/EntityForm.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { ChangeHistory } from '../PendingPage.js'
import { ProvenancePanel, toCamel, toPatchShape } from './shared.js'

function formatDate(value: unknown): string {
  return typeof value === 'string' ? new Date(value).toLocaleDateString() : ''
}

// Item 3.14's purpose-made Ingredient layout: "its quotes by supplier,
// the preferred one marked, price history" on top of the generic
// name/unit/allergens fields.
export function IngredientDetail({ entityType, id }: { entityType: EntityTypeDef; id: string }) {
  const { t } = useLocale()
  const { tenantId } = useBusinessStore()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)

  const rowQuery = useQuery({
    queryKey: ['entity-row', tenantId, 'ingredient', id],
    queryFn: () => readEntityRow(tenantId, 'ingredient', id),
  })
  const quotesQuery = useQuery({
    queryKey: ['entities', tenantId, 'quote', { ingredient_id: id }],
    queryFn: () => listEntities(tenantId, 'quote', { filters: { ingredient_id: id }, sort: 'quoted_at', order: 'desc', limit: 100 }),
  })
  // Suppliers are few for a single restaurant — resolving the whole list
  // client-side is simpler than a per-quote name lookup.
  const suppliersQuery = useQuery({
    queryKey: ['entities', tenantId, 'supplier', 'all'],
    queryFn: () => listEntities(tenantId, 'supplier', { limit: 200 }),
  })
  const supplierNames = new Map((suppliersQuery.data?.rows ?? []).map((s) => [String(s.id), String(s.name ?? '')]))

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => updateEntityRow(tenantId, 'ingredient', id, patch),
    onSuccess: async () => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['entity-row', tenantId, 'ingredient', id] })
      await queryClient.invalidateQueries({ queryKey: ['entities', tenantId, 'ingredient'] })
    },
    onError: (e: Error) => setError(e.message),
  })

  if (rowQuery.isPending) return <p>{t('common.loading')}</p>
  if (!rowQuery.data) return <p>{t('data.row.notFound')}</p>
  const row = rowQuery.data
  const quotes = quotesQuery.data?.rows ?? []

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
        <h3>{t('data.ingredient.quotes')}</h3>
        {quotes.length === 0 && <p>{t('data.ingredient.noQuotes')}</p>}
        {quotes.length > 0 && (
          <table className="settings-table">
            <thead>
              <tr>
                <th>{t('data.ingredient.supplier')}</th>
                <th>{t('data.ingredient.price')}</th>
                <th>{t('data.ingredient.unit')}</th>
                <th>{t('data.ingredient.quotedAt')}</th>
                <th>{t('data.ingredient.preferred')}</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((quote) => (
                <tr key={String(quote.id)}>
                  <td>{supplierNames.get(String(quote[toCamel('supplier_id')])) ?? ''}</td>
                  <td>{String(quote.pricePerUnit ?? '')}</td>
                  <td>{String(quote.unit ?? '')}</td>
                  <td>{formatDate(quote.quotedAt)}</td>
                  <td>{quote.preferred ? '✓' : ''}</td>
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
        <ChangeHistory entityTypeKey="ingredient" rowId={id} />
      </section>
    </div>
  )
}
