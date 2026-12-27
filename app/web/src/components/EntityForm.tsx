import { useState, type FormEvent } from 'react'
import type { EntityFieldDef, EntityTypeDef } from '../api/client.js'
import { useLocale } from '../i18n/LocaleContext.js'
import { RefSelect } from './RefSelect.js'
import { localized, namesFirst } from '../pages/data/shared.js'

const FORM_FIELD_TYPES = new Set<EntityFieldDef['type']>(['string', 'number', 'date', 'boolean', 'ref', 'json', 'array'])

// Draft form state is always a string (or boolean for a checkbox) — the
// patch built on submit converts back to what each field type needs. A
// list is edited as comma-separated text.
type Draft = Record<string, string | boolean>

function draftFromRow(fields: EntityFieldDef[], row: Record<string, unknown> | undefined): Draft {
  const draft: Draft = {}
  for (const field of fields) {
    const value = row?.[field.key]
    if (field.type === 'boolean') draft[field.key] = Boolean(value)
    else if (value === undefined || value === null) draft[field.key] = ''
    else if (field.type === 'array') draft[field.key] = Array.isArray(value) ? value.join(', ') : ''
    else if (field.type === 'json') draft[field.key] = JSON.stringify(value)
    else if (field.type === 'date' && typeof value === 'string') draft[field.key] = value.slice(0, 10)
    else draft[field.key] = String(value)
  }
  return draft
}

function valueFromDraft(field: EntityFieldDef, value: string | boolean): unknown {
  if (typeof value === 'boolean') return value
  if (field.type === 'array') {
    return value
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
  }
  if (value === '') return null
  if (field.type === 'json') {
    try {
      return JSON.parse(value)
    } catch {
      return value
    }
  }
  return value
}

// Only what differs from where the form started (item 3.36): saving a new
// description must not resubmit the price or the allergens, which always
// wait for confirmation. Emptying a field clears it. On a new row that
// leaves blanks out, so the database's defaults apply.
function patchFromDraft(fields: EntityFieldDef[], draft: Draft, initial: Draft): Record<string, unknown> {
  const changed = fields.filter((field) => draft[field.key] !== initial[field.key])
  return Object.fromEntries(changed.map((field) => [field.key, valueFromDraft(field, draft[field.key]!)]))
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
  // Where the row came from is shown on its page, not typed in.
  const fields = namesFirst(entityType.fields.filter((f) => FORM_FIELD_TYPES.has(f.type) && f.refEntityTypeKey !== 'provenance'))
  const initial = draftFromRow(fields, initialValues)
  const [draft, setDraft] = useState<Draft>(initial)
  const patch = patchFromDraft(fields, draft, initial)

  const setField = (key: string, value: string | boolean) => setDraft((prev) => ({ ...prev, [key]: value }))

  const onFormSubmit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit(patch)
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
          ) : field.type === 'ref' && field.refEntityTypeKey ? (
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
              placeholder={field.type === 'array' ? t('data.field.commaSeparated') : undefined}
            />
          )}
        </label>
      ))}

      {error && <div className="settings-error">{error}</div>}

      <div className="settings-form-actions">
        <button type="submit" disabled={submitting || Object.keys(patch).length === 0}>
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
