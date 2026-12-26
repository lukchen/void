import { useMutation, useQuery } from '@tanstack/react-query'
import type { BilingualText, EntityFieldDef } from '../../api/client.js'
import { fetchProvenanceFile, getProvenance } from '../../api/client.js'
import { useBusinessStore } from '../../business/BusinessStoreContext.js'
import { useLocale } from '../../i18n/LocaleContext.js'
import type { Locale } from '../../i18n/translations.js'

// Catalog names/descriptions are bilingual (rule 11 — never normalised
// to one language); this is the one place that picks which half to show,
// falling back to whichever half exists rather than an empty label.
export function localized(text: BilingualText | Partial<BilingualText> | undefined, locale: Locale): string {
  if (!text) return ''
  return text[locale] ?? text.zh ?? text.en ?? ''
}

// Catalog field keys are snake_case (DB column names); a row off the
// generic list/read endpoints is a plain Drizzle select result, keyed by
// the table's JS property names — this codebase's schema (db/schema.ts)
// always derives those as the straightforward camelCase of the same
// name, so this mirrors that convention rather than being a second
// source of truth for it.
export function toCamel(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

// The inverse direction a row needs before EntityForm can prefill an
// edit — the form (and the create_<entity>/update_<entity> tools it
// submits to) works in catalog field keys, never JS property names.
export function toPatchShape(row: Record<string, unknown>, fields: EntityFieldDef[]): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const field of fields) patch[field.key] = row[toCamel(field.key)]
  return patch
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString()
}

// Item 3.14: "every value links to its source" — the provenance side.
// Resolves lazily (only once a row with a provenance_id is shown), and
// never inlines the raw file's bytes into the page; "view source file"
// fetches them on click and opens them in a new tab.
export function ProvenancePanel({ provenanceId }: { provenanceId: string | null | undefined }) {
  const { t, locale } = useLocale()
  const { tenantId } = useBusinessStore()

  const provenanceQuery = useQuery({
    queryKey: ['provenance', tenantId, provenanceId],
    queryFn: () => getProvenance(tenantId, provenanceId!),
    enabled: !!provenanceId,
  })
  const fileMutation = useMutation({
    mutationFn: async () => {
      const { blob } = await fetchProvenanceFile(tenantId, provenanceId!)
      const url = URL.createObjectURL(blob)
      window.open(url, '_blank')
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    },
  })

  if (!provenanceId) return <p className="data-provenance-none">{t('data.row.provenance.none')}</p>
  if (provenanceQuery.isPending) return <p>{t('common.loading')}</p>
  if (provenanceQuery.isError) return <p className="settings-error">{(provenanceQuery.error as Error).message}</p>

  const resolved = provenanceQuery.data
  if (!resolved) return null

  return (
    <div className="data-provenance">
      {resolved.source === 'manual' ? (
        <p>
          {t('data.row.provenance.manual')}
          {resolved.enteredBy && (
            <>
              {' — '}
              {t('data.row.provenance.enteredBy')}: {resolved.enteredBy}
            </>
          )}
        </p>
      ) : (
        <p>
          {t('data.row.provenance.rawFile')}
          {resolved.rawFile && <> — {resolved.rawFile.originalName}</>}
        </p>
      )}
      <p>
        {t('data.row.provenance.enteredAt')}: {formatDate(resolved.enteredAt)}
      </p>
      {resolved.locator && <p>{resolved.locator}</p>}
      {resolved.note && <p>{resolved.note}</p>}
      {resolved.rawFile && (
        <button type="button" onClick={() => fileMutation.mutate()} disabled={fileMutation.isPending}>
          {t('data.row.provenance.viewFile')}
        </button>
      )}
    </div>
  )
}
