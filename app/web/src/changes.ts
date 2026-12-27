import type { TranslationKey } from './i18n/translations.js'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const isId = (value: string) => value.replace(UUID, '') === ''

interface Words {
  labels: Record<string, string>
  t: (key: TranslationKey) => string
  // What the catalog calls an entity type.
  typeName: (entityTypeKey: string) => string
}

// One value of a change, in words: an id becomes the name of what it
// stands for, and says so when nothing is known about it.
export function changeValue(value: unknown, field: { key: string; type: string } | undefined, words: Words): string {
  const { labels, t, typeName } = words
  if (value === null || value === undefined || value === '') return t('pending.value.empty')
  if (field?.type === 'binary') return t('pending.value.file')
  if (typeof value === 'boolean') return t(value ? 'pending.value.yes' : 'pending.value.no')
  if (Array.isArray(value)) {
    if (value.length === 0) return t('pending.value.empty')
    if (value.every((item) => typeof item !== 'object')) return value.map((item) => changeValue(item, undefined, words)).join(', ')
  }
  if (typeof value === 'object') return JSON.stringify(value).replace(UUID, (id) => labels[id] ?? t('pending.value.unknown'))
  const text = String(value)
  if (isId(text)) return labels[text] ?? t('pending.value.unknown')
  if (field?.key === 'entity_type_key') return typeName(text)
  if (field?.type === 'date') {
    const date = new Date(text)
    if (!Number.isNaN(date.getTime())) return date.toLocaleString()
  }
  return text
}

const REASONS: Record<string, TranslationKey> = {
  catalog_risk_tier: 'pending.reason.catalog_risk_tier',
  caller_flagged_low_confidence: 'pending.reason.caller_flagged_low_confidence',
  refers_to_pending_row: 'pending.reason.refers_to_pending_row',
}
const NOTE = 'caller_note: '

// Why a change waits (writer/service.ts), in words; the note is whoever
// proposed it speaking, so it stays as written.
export function changeReason(reason: string, t: Words['t']): string {
  if (reason.startsWith(NOTE)) return `${t('pending.reason.caller_note')}: ${reason.slice(NOTE.length)}`
  return REASONS[reason] ? t(REASONS[reason]) : reason
}

const ACTORS: Record<string, TranslationKey> = {
  'local-ai': 'pending.actor.local-ai',
  ai: 'pending.actor.ai',
  'system:auto-approve': 'pending.actor.system:auto-approve',
}

// Who proposed or decided it: a person's or an AI connection's own name.
export function changeActor(actor: string, { labels, t }: Pick<Words, 'labels' | 't'>): string {
  if (labels[actor]) return labels[actor]
  if (ACTORS[actor]) return t(ACTORS[actor])
  if (actor.startsWith('token:')) return t('pending.actor.token')
  return isId(actor.replace(/^user:/, '')) ? t('pending.actor.user') : actor
}
