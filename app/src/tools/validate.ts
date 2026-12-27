import type { EntityTypeRecord, FieldRecord } from '../catalog/service.js'
import { ToolError } from './execute.js'

// Item 3.22: "Validate input against the catalog before writing. Name the
// field, what was wrong and what is accepted; for an unknown field, list
// the valid ones" — this runs before coerceFieldTypes/Writer.propose, on
// the wire-format values exactly as a caller sent them (ISO date strings,
// base64 for binary, decimal strings for money/quantity — rule 1), so a
// bad shape is caught here with a message naming the fix, instead of
// crashing inside Drizzle/Postgres with "value.map is not a function" or
// a raw constraint name (the two failures this item was filed over).
const DECIMAL_STRING = /^-?\d+(\.\d+)?$/

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'a list'
  return typeof value
}

function fieldTypeMismatch(field: FieldRecord, value: unknown): string | null {
  switch (field.type) {
    case 'string':
      if (typeof value !== 'string') return `"${field.key}" must be text (got ${describe(value)})`
      return null
    case 'number':
      // Rule 1: money and quantity fields are exact decimals, passed as a
      // string ("3.00"), never a JSON number — a float here is exactly
      // the mistake rule 1 exists to catch, not just a shape nitpick.
      if (typeof value !== 'string' || !DECIMAL_STRING.test(value)) {
        return `"${field.key}" must be a decimal string like "3.00" (got ${describe(value)}), not a number — exact values only, never a float`
      }
      return null
    case 'boolean':
      if (typeof value !== 'boolean') return `"${field.key}" must be true or false (got ${describe(value)})`
      return null
    case 'date':
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        return `"${field.key}" must be a date/time string Date.parse can read, e.g. "2026-12-26" or an ISO timestamp (got ${describe(value)})`
      }
      return null
    case 'ref':
      if (typeof value !== 'string' || value.length === 0) {
        return `"${field.key}" must be the id of a "${field.refEntityTypeKey}" (got ${describe(value)})`
      }
      return null
    case 'binary':
      if (typeof value !== 'string') return `"${field.key}" must be base64-encoded file content as a string (got ${describe(value)})`
      return null
    case 'array':
      if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
        return `"${field.key}" must be a list of text values, e.g. ["soy", "wheat"] (got ${describe(value)})`
      }
      return null
    case 'json':
      // Deliberately unshaped (e.g. view.filter, trigger.condition) — the
      // feature block that owns this field defines its own structure, not
      // the catalog; any JSON-serializable value is accepted here.
      return null
  }
}

// No required-field check here: the catalog's `required` flag means "this
// column is NOT NULL", not "the caller must always supply it" — several
// required columns (raw_file.received_at, for one) have a DB-level
// default and are routinely omitted on create. A genuinely missing,
// default-less required field still fails, just one layer down, as a
// 23502 not_null_violation — translated by toToolError in execute.ts.
export function validatePatchAgainstCatalog(entityType: EntityTypeRecord & { fields: FieldRecord[] }, patch: Record<string, unknown>): void {
  const fieldsByKey = new Map(entityType.fields.map((field) => [field.key, field]))

  for (const key of Object.keys(patch)) {
    const field = fieldsByKey.get(key)
    if (!field) {
      const validKeys = entityType.fields.map((f) => f.key)
      throw new ToolError(
        `"${key}" is not a field on "${entityType.key}". Valid fields: ${validKeys.length > 0 ? validKeys.join(', ') : '(none)'}`,
      )
    }
    const value = patch[key]
    if (value === null) continue // explicit null clears a nullable field; the DB enforces not-null ones.
    const mismatch = fieldTypeMismatch(field, value)
    if (mismatch) throw new ToolError(mismatch)
  }
}
