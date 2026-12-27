import { useQuery } from '@tanstack/react-query'
import { listEntities } from '../api/client.js'
import { useBusinessStore } from '../business/BusinessStoreContext.js'

const MAX_OPTIONS = 200

export function rowLabel(row: Record<string, unknown>): string {
  return [row.nameZh, row.nameEn, row.name].filter(Boolean).join(' / ') || String(row.key ?? row.id)
}

// Picks a row by name for any `ref` field. With more rows than a list can
// hold, it is a text box instead: the tools accept an exact name too.
export function RefSelect({
  entityTypeKey,
  value,
  onChange,
  required,
  emptyLabel = '',
  extra,
}: {
  entityTypeKey: string
  value: string
  onChange: (value: string) => void
  required?: boolean
  emptyLabel?: string
  extra?: { value: string; label: string }
}) {
  const { tenantId } = useBusinessStore()
  const { data } = useQuery({
    queryKey: ['entities', tenantId, entityTypeKey, 'all'],
    queryFn: () => listEntities(tenantId, entityTypeKey, { limit: MAX_OPTIONS }),
  })
  if (data && data.total > MAX_OPTIONS) {
    return <input type="text" required={required} value={value} onChange={(e) => onChange(e.target.value)} />
  }
  const options = (data?.rows ?? []).map((row) => ({ value: String(row.id), label: rowLabel(row) })).sort((a, b) => a.label.localeCompare(b.label))
  // Whatever is stored stays selectable, even while the list loads.
  if (value && value !== extra?.value && !options.some((option) => option.value === value)) options.unshift({ value, label: value })
  return (
    <select required={required} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {extra && <option value={extra.value}>{extra.label}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}
