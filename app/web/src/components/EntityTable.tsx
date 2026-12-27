import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { listEntities, type EntityFieldDef, type EntityTypeDef } from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { RefSelect } from './RefSelect.js'
import { localized, toCamel } from '../pages/data/shared.js'

const PAGE_SIZE = 20
const NONE = 'none'

const LIST_COLUMN_TYPES = new Set<EntityFieldDef['type']>(['string', 'number', 'date', 'boolean', 'ref'])

// Item 3.14: "lists... generated from the catalog so a newly registered
// entity type gets a usable page with no code change" (rules 3, 10) —
// this is that generic list: searchable (partial match, both languages,
// via the new human-facing /entities endpoint), sortable, paginated.
export function EntityTable({
  entityType,
  filters,
  onSelectRow,
}: {
  entityType: EntityTypeDef
  filters?: Record<string, string>
  onSelectRow: (id: string) => void
}) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [sort, setSort] = useState<string | undefined>(undefined)
  const [order, setOrder] = useState<'asc' | 'desc'>('asc')

  // Every reference can be filtered by; `''` is any, NONE is rows without one.
  const [refFilters, setRefFilters] = useState<Record<string, string>>({})

  const refFields = entityType.fields.filter((f) => f.type === 'ref' && f.refEntityTypeKey !== 'provenance' && !(filters && f.key in filters))
  // Names first; where a row came from is on its own page.
  const listed = entityType.fields.filter((f) => LIST_COLUMN_TYPES.has(f.type) && f.refEntityTypeKey !== 'provenance')
  const columns = [...listed.filter((f) => f.key.startsWith('name')), ...listed.filter((f) => !f.key.startsWith('name'))].slice(0, 6)

  const allFilters = {
    ...filters,
    ...Object.fromEntries(Object.entries(refFilters).filter(([, value]) => value !== '').map(([key, value]) => [key, value === NONE ? '' : value])),
  }

  const listQuery = useQuery({
    queryKey: ['entities', tenantId, entityType.key, query, offset, sort, order, allFilters],
    queryFn: () => listEntities(tenantId, entityType.key, { query: query || undefined, limit: PAGE_SIZE, offset, sort, order, filters: allFilters }),
  })
  const rows = listQuery.data?.rows ?? []
  const total = listQuery.data?.total ?? 0
  const page = Math.floor(offset / PAGE_SIZE) + 1
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const onSort = (fieldKey: string) => {
    if (sort === fieldKey) setOrder(order === 'asc' ? 'desc' : 'asc')
    else {
      setSort(fieldKey)
      setOrder('asc')
    }
    setOffset(0)
  }

  return (
    <div className="data-table-wrap">
      <input
        type="search"
        className="data-search"
        placeholder={t('data.search')}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setOffset(0)
        }}
      />

      {refFields.length > 0 && (
        <div className="data-filters">
          {refFields.map((field) => (
            <label key={field.key}>
              {localized(field.name, locale)}{' '}
              <RefSelect
                entityTypeKey={field.refEntityTypeKey!}
                value={refFilters[field.key] ?? ''}
                emptyLabel={t('data.filter.any')}
                extra={{ value: NONE, label: t('data.filter.none') }}
                onChange={(value) => {
                  setRefFilters((prev) => ({ ...prev, [field.key]: value }))
                  setOffset(0)
                }}
              />
            </label>
          ))}
        </div>
      )}

      {rows.length === 0 && !listQuery.isPending && <p>{t('data.noResults')}</p>}

      {rows.length > 0 && (
        <table className="settings-table">
          <thead>
            <tr>
              {columns.map((field) => (
                <th key={field.key}>
                  <button type="button" className="data-sort-button" onClick={() => onSort(field.key)}>
                    {localized(field.name, locale)}
                    {sort === field.key && (order === 'asc' ? ' ▲' : ' ▼')}
                  </button>
                </th>
              ))}
              <th>{t('data.column.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = String(row.id)
              return (
                <tr key={id}>
                  {columns.map((field) => (
                    <td key={field.key}>{(row.names as Record<string, string> | undefined)?.[field.key] ?? formatCellValue(row[toCamel(field.key)])}</td>
                  ))}
                  <td>
                    <button type="button" onClick={() => onSelectRow(id)}>
                      {t('data.view')}
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <div className="data-pagination">
        <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
          {t('data.pagination.prev')}
        </button>
        <span>
          {t('data.pagination.total')} {total} {t('data.pagination.rows')} · {page} {t('data.pagination.pageOf')} {totalPages}
        </span>
        <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
          {t('data.pagination.next')}
        </button>
      </div>
    </div>
  )
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? '✓' : ''
  if (Array.isArray(value)) return value.join(', ')
  if (value instanceof Date) return value.toLocaleDateString()
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value).toLocaleDateString()
  return String(value)
}
