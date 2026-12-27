import { useState, type FormEvent } from 'react'
import type { EntityFieldDef, EntityTypeDef } from '../api/client.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { RefSelect } from './RefSelect.js'
import { localized } from '../pages/data/shared.js'

const FORM_FIELD_TYPES = new Set<EntityFieldDef['type']>(['string', 'number', 'date', 'boolean', 'ref', 'json'])

// Draft form state is always a string (or boolean for a checkbox) — the
// patch built on submit converts back to what each field type needs.
type Draft = Record<string, string | boolean>

// Some catalog `string` fields (e.g. ingredient.allergens) actually hold
// a Postgres text array — the catalog schema has no dedicated array
// type yet (a genuine, pre-existing modeling gap, not this item's to
// fix). Detected generically from the row's own runtime value rather
// than hardcoded by field name, so this holds for any such field on any
// entity type: edited as a comma-separated list, round-tripped back to
// an array on submit.
function detectArrayFields(fields: EntityFieldDef[], row: Record<string, unknown> | undefined): Set<string> {
  const keys = new Set<string>()
  for (const field of fields) if (Array.isArray(row?.[field.key])) keys.add(field.key)
  return keys
}

function draftFromRow(fields: EntityFieldDef[], row: Record<string, unknown> | undefined, arrayFields: Set<string>): Draft {
  const draft: Draft = {}
  for (const field of fields) {
    const value = row?.[field.key]
    if (field.type === 'boolean') draft[field.key] = Boolean(value)
    else if (arrayFields.has(field.key)) draft[field.key] = Array.isArray(value) ? value.join(', ') : ''
    else if (field.type === 'json') draft[field.key] = value === undefined ? '' : JSON.stringify(value)
    else if (field.type === 'date' && typeof value === 'string') draft[field.key] = value.slice(0, 10)
    else draft[field.key] = value === undefined || value === null ? '' : String(value)
  }
  return draft
}

function patchFromDraft(fields: EntityFieldDef[], draft: Draft, arrayFields: Set<string>): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const field of fields) {
    const value = draft[field.key]
    if (field.type === 'boolean') {
      patch[field.key] = Boolean(value)
      continue
    }
    if (arrayFields.has(field.key)) {
      patch[field.key] = String(value ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
      continue
    }
    if (value === '' || value === undefined) {
      if (field.required) patch[field.key] = ''
      continue
    }
    if (field.type === 'json') {
      try {
        patch[field.key] = JSON.parse(String(value))
      } catch {
        patch[field.key] = value
      }
      continue
    }
    patch[field.key] = value
  }
  return patch
}

// Item 3.14: "simple create/edit forms" (bulk entry stays the AI's job) —
// driven entirely by each field's catalog type (rule 3, rule 10), so a
// newly registered entity type gets a usable form with no code change.
export function EntityForm({
  entityType,
  initialValues,
  onSubmit,
  onCancel,
  submitting,
  error,
}: {
  entityType: EntityTypeDef
  initialValues?: Record<string, unknown>
  onSubmit: (patch: Record<string, unknown>) => void
  onCancel?: () => void
  submitting?: boolean
  error?: string | null
}) {
  const { t, locale } = useLocale()
  const fields = entityType.fields.filter((f) => FORM_FIELD_TYPES.has(f.type))
  const [arrayFields] = useState(() => detectArrayFields(fields, initialValues))
  const [draft, setDraft] = useState<Draft>(() => draftFromRow(fields, initialValues, arrayFields))

  const setField = (key: string, value: string | boolean) => setDraft((prev) => ({ ...prev, [key]: value }))

  const onFormSubmit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit(patchFromDraft(fields, draft, arrayFields))
  }

  return (
    <form className="settings-form" onSubmit={onFormSubmit}>
      {fields.map((field) => (
        <label key={field.key}>
          {localized(field.name, locale)}
          {field.required && <span className="data-field-required"> *</span>}
          {localized(field.description, locale) && <small className="data-field-help">{localized(field.description, locale)}</small>}
          {field.type === 'boolean' ? (
            <input type="checkbox" checked={Boolean(draft[field.key])} onChange={(e) => setField(field.key, e.target.checked)} />
          ) : field.type === 'date' ? (
            <input
              type="date"
              required={field.required}
              value={String(draft[field.key] ?? '')}
              onChange={(e) => setField(field.key, e.target.value)}
            />
          ) : field.type === 'ref' && field.refEntityTypeKey && field.refEntityTypeKey !== 'provenance' ? (
            <RefSelect
              entityTypeKey={field.refEntityTypeKey}
              required={field.required}
              value={String(draft[field.key] ?? '')}
              onChange={(value) => setField(field.key, value)}
            />
          ) : field.type === 'json' ? (
            <textarea
              required={field.required}
              value={String(draft[field.key] ?? '')}
              onChange={(e) => setField(field.key, e.target.value)}
            />
          ) : (
            <input
              type="text"
              required={field.required}
              value={String(draft[field.key] ?? '')}
              onChange={(e) => setField(field.key, e.target.value)}
              placeholder={arrayFields.has(field.key) ? t('data.field.commaSeparated') : undefined}
            />
          )}
        </label>
      ))}

      {error && <div className="settings-error">{error}</div>}

      <div className="settings-form-actions">
        <button type="submit" disabled={submitting}>
          {t('common.save')}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            {t('common.cancel')}
          </button>
        )}
      </div>
    </form>
  )
}
