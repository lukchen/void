import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Decimal } from 'decimal.js'
import { createEntityRow, listEntities, readEntityRow, updateEntityRow, type EntityTypeDef } from '../../api/client.js'
import { EntityForm } from '../../components/EntityForm.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import { ChangeHistory } from '../PendingPage.js'
import { ProvenancePanel, toCamel, toPatchShape } from './shared.js'

function formatDate(value: unknown): string {
  return typeof value === 'string' ? new Date(value).toLocaleDateString() : ''
}

// Item 3.20: "ingredient-specific conversions ... become readable and
// writable ... on the ingredient page. They go through the Writer with
// provenance: creating is auto" — a plain create_unit_conversion call
// (unit-conversion-entities.ts), scoped to this ingredient by always
// sending its id, same generated-tool path the AI uses (rule 10).
function ConversionsSection({ tenantId, ingredientId }: { tenantId: string; ingredientId: string }) {
  const { t } = useLocale()
  const queryClient = useQueryClient()
  const [fromUnit, setFromUnit] = useState('')
  const [toUnit, setToUnit] = useState('')
  const [factor, setFactor] = useState('')
  const [error, setError] = useState<string | null>(null)

  const conversionsQuery = useQuery({
    queryKey: ['entities', tenantId, 'unit_conversion', { ingredient_id: ingredientId }],
    queryFn: () => listEntities(tenantId, 'unit_conversion', { filters: { ingredient_id: ingredientId }, limit: 100 }),
  })
  const conversions = conversionsQuery.data?.rows ?? []

  const addMutation = useMutation({
    mutationFn: () =>
      createEntityRow(tenantId, 'unit_conversion', { from_unit: fromUnit, to_unit: toUnit, factor, ingredient_id: ingredientId }),
    onSuccess: async () => {
      setError(null)
      setFromUnit('')
      setToUnit('')
      setFactor('')
      await queryClient.invalidateQueries({ queryKey: ['entities', tenantId, 'unit_conversion'] })
    },
    onError: (e: Error) => setError(e.message),
  })

  return (
    <section className="data-detail-section">
      <h3>{t('data.ingredient.conversions')}</h3>
      {conversions.length === 0 ? (
        <p>{t('data.ingredient.noConversions')}</p>
      ) : (
        <table className="settings-table">
          <thead>
            <tr>
              <th>{t('data.ingredient.fromUnit')}</th>
              <th>{t('data.ingredient.toUnit')}</th>
              <th>{t('data.ingredient.factor')}</th>
            </tr>
          </thead>
          <tbody>
            {conversions.map((row) => (
              <tr key={String(row.id)}>
                <td>{String(row.fromUnit ?? '')}</td>
                <td>{String(row.toUnit ?? '')}</td>
                <td>{String(row.factor ?? '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form
        className="settings-form"
        onSubmit={(e) => {
          e.preventDefault()
          addMutation.mutate()
        }}
      >
        <label>
          {t('data.ingredient.fromUnit')}
          <input type="text" required value={fromUnit} onChange={(e) => setFromUnit(e.target.value)} />
        </label>
        <label>
          {t('data.ingredient.toUnit')}
          <input type="text" required value={toUnit} onChange={(e) => setToUnit(e.target.value)} />
        </label>
        <label>
          {t('data.ingredient.factor')}
          <input type="text" required value={factor} onChange={(e) => setFactor(e.target.value)} />
        </label>
        {error && <div className="settings-error">{error}</div>}
        <div className="settings-form-actions">
          <button type="submit" disabled={addMutation.isPending}>
            {t('data.ingredient.addConversion')}
          </button>
        </div>
      </form>
    </section>
  )
}

// "Ask for yield in plain words: '10 lb bought -> 8 lb usable', and show
// the resulting ratio" — mirrors blocks/yield-loss.ts's
// `ratioFromQuantities` exactly (same guard order, same exact decimal
// division) so the live preview here never disagrees with what the
// backend would compute from the same two numbers. "Creating is auto,
// changing an existing one is confirm" (rule 8) — this one row's
// create-vs-update branch is the only place that distinction is made;
// the Writer itself is what actually enforces it.
function previewRatio(rawQuantity: string, usableQuantity: string): string | null {
  if (!rawQuantity || !usableQuantity) return null
  try {
    const raw = new Decimal(rawQuantity)
    const usable = new Decimal(usableQuantity)
    if (!raw.gt(0) || !usable.gt(0) || usable.gt(raw)) return null
    return usable.dividedBy(raw).toString()
  } catch {
    return null
  }
}

function YieldSection({ tenantId, ingredientId }: { tenantId: string; ingredientId: string }) {
  const { t } = useLocale()
  const queryClient = useQueryClient()
  const [rawQuantity, setRawQuantity] = useState('')
  const [usableQuantity, setUsableQuantity] = useState('')
  const [unit, setUnit] = useState('')
  const [error, setError] = useState<string | null>(null)

  const yieldQuery = useQuery({
    queryKey: ['entities', tenantId, 'yield_ratio', { ingredient_id: ingredientId }],
    queryFn: () => listEntities(tenantId, 'yield_ratio', { filters: { ingredient_id: ingredientId }, limit: 1 }),
  })
  const existing = yieldQuery.data?.rows[0]
  const ratio = previewRatio(rawQuantity, usableQuantity)

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!ratio) throw new Error('enter a raw and a usable quantity first')
      return existing
        ? updateEntityRow(tenantId, 'yield_ratio', String(existing.id), { ratio })
        : createEntityRow(tenantId, 'yield_ratio', { ingredient_id: ingredientId, ratio })
    },
    onSuccess: async () => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['entities', tenantId, 'yield_ratio'] })
      await queryClient.invalidateQueries({ queryKey: ['pending-changes', tenantId] })
    },
    onError: (e: Error) => setError(e.message),
  })

  return (
    <section className="data-detail-section">
      <h3>{t('data.ingredient.yield')}</h3>
      <p>{existing ? `${t('data.ingredient.yieldCurrent')}: ${String(existing.ratio ?? '')}` : t('data.ingredient.yieldNone')}</p>
      <p className="data-cost-hint">{t('data.ingredient.yieldHint')}</p>

      <form
        className="settings-form"
        onSubmit={(e) => {
          e.preventDefault()
          saveMutation.mutate()
        }}
      >
        <label>
          {t('data.ingredient.yieldRaw')}
          <input type="text" required value={rawQuantity} onChange={(e) => setRawQuantity(e.target.value)} />
        </label>
        <label>
          {t('data.ingredient.yieldUsable')}
          <input type="text" required value={usableQuantity} onChange={(e) => setUsableQuantity(e.target.value)} />
        </label>
        <label>
          {t('data.ingredient.yieldUnit')}
          <input type="text" required value={unit} onChange={(e) => setUnit(e.target.value)} />
        </label>
        {ratio && (
          <p>
            {t('data.ingredient.yieldResult')}: {ratio}
          </p>
        )}
        {error && <div className="settings-error">{error}</div>}
        <div className="settings-form-actions">
          <button type="submit" disabled={saveMutation.isPending || !ratio}>
            {t('data.ingredient.yieldSave')}
          </button>
        </div>
      </form>
    </section>
  )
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
                <th>{t('data.ingredient.product')}</th>
                <th>{t('data.ingredient.price')}</th>
                <th>{t('data.ingredient.unit')}</th>
                <th>{t('data.ingredient.pack')}</th>
                <th>{t('data.ingredient.minimumOrder')}</th>
                <th>{t('data.ingredient.quotedAt')}</th>
                <th>{t('data.ingredient.preferred')}</th>
                <th>{t('data.ingredient.note')}</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((quote) => (
                <tr key={String(quote.id)}>
                  <td>{supplierNames.get(String(quote[toCamel('supplier_id')])) ?? ''}</td>
                  <td>{[quote.brand, quote.specification, quote.itemNumber && `#${String(quote.itemNumber)}`].filter(Boolean).join(', ')}</td>
                  <td>
                    {String(quote.pricePerUnit ?? '')}
                    {Boolean(quote.isEstimate) && ` (${t('data.ingredient.estimate')})`}
                  </td>
                  <td>{String(quote.unit ?? '')}</td>
                  <td>
                    {quote.packQuantity ? `${String(quote.packQuantity)} ${String(quote.unit)}` : ''}
                    {quote.packPrice ? `, ${String(quote.packPrice)}` : ''}
                  </td>
                  <td>{String(quote.minimumOrder ?? '')}</td>
                  <td>{quote.quotedAt ? formatDate(quote.quotedAt) : t('data.ingredient.dateUnknown')}</td>
                  <td>{quote.preferred ? '✓' : ''}</td>
                  <td>{String(quote.note ?? '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <ConversionsSection tenantId={tenantId} ingredientId={id} />
      <YieldSection tenantId={tenantId} ingredientId={id} />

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
