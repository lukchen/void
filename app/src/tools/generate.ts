import type { Catalog, FieldRecord } from '../catalog/service.js'
import { NAME_FIELD_KEYS } from '../entities/names.js'

export type ToolOperation = 'create' | 'read' | 'update' | 'search'

export interface ToolDefinition {
  name: string
  entityTypeKey: string
  operation: ToolOperation
  description: string
  // A JSON-Schema-shaped object, generated from the catalog's field
  // records (rule 2: the catalog is the one definition; this is derived
  // from it, never hand-written per entity type).
  inputSchema: {
    type: 'object'
    properties: Record<string, { type: string; description?: string; format?: string; items?: { type: string } }>
    required: string[]
  }
  // Which fields, if touched by this call, might make the write wait in
  // `pending` (rule 8) — so a caller can see the risk before calling,
  // not just discover it from the response.
  riskTiers?: Record<string, 'auto' | 'confirm'>
}

function jsonSchemaType(field: FieldRecord): { type: string; format?: string; items?: { type: string } } {
  switch (field.type) {
    case 'string':
      return { type: 'string' }
    case 'number':
      // Rule 1: exact decimals, never a float — this field's value is a
      // decimal string ("3.00"), not a JSON number, same as every money
      // or quantity field in this catalog (src/tools/validate.ts enforces
      // the same thing on the way in).
      return { type: 'string' }
    case 'boolean':
      return { type: 'boolean' }
    case 'date':
      return { type: 'string', format: 'date-time' }
    case 'ref':
      return { type: 'string' }
    case 'json':
      return { type: 'object' }
    case 'binary':
      // OpenAPI's convention for base64-encoded bytes over JSON.
      return { type: 'string', format: 'byte' }
    case 'array':
      return { type: 'array', items: { type: 'string' } }
  }
}

function fieldDescription(field: FieldRecord): string {
  const label = `${field.name.en} / ${field.name.zh}`
  const described = field.description.en ? `${label} — ${field.description.en}` : label
  return field.type === 'ref' ? `${described} (id or exact name of a "${field.refEntityTypeKey}")` : described
}

// Item 3.4: every create/update tool accepts these two optional, always-
// present meta fields alongside the entity's own fields — double
// underscores mark them as not a catalog field, so they can never collide
// with one. `__low_confidence__` can only push a write toward `confirm`
// (tools/execute.ts strips them before building the patch and passes them
// to Writer.propose); `__confidence_note__` is free text for a human
// reviewing `pending`, carrying no weight of its own.
const CONFIDENCE_SIGNAL_PROPERTIES = {
  __low_confidence__: { type: 'boolean', description: 'Flag this call as low-confidence — pushes the write to pending even if the catalog marks it auto (item 3.4)' },
  __confidence_note__: { type: 'string', description: 'Free text for a human reviewing a pending write (e.g. "OCR confidence 42%")' },
}

// Item 3.8: a person typing a value directly (not the AI, not a batch
// read off a raw file) gets `manual` provenance — who and when. Same
// double-underscore convention and the same strip-before-patch handling
// (tools/execute.ts's extractProvenanceSignal) as the confidence signal
// above. A no-op when the entity type has no `provenance_id` field, or
// when the caller already set one explicitly.
const PROVENANCE_SIGNAL_PROPERTIES = {
  __entered_by__: { type: 'string', description: 'Set when a person typed this value directly — records "manual" provenance for who and when (item 3.8)' },
}

// Item 3.17: "creating the same record twice after a timeout must be
// safe" — an AI client that got no response can retry the exact same
// call with the same key and get back the first call's change record
// instead of a duplicate (writer/service.ts's propose).
const IDEMPOTENCY_SIGNAL_PROPERTIES = {
  __idempotency_key__: { type: 'string', description: 'Retrying this exact call after a timeout? Pass the same key and get back the original result, not a duplicate (item 3.17)' },
}

// Item 3.31: search used to stop silently at 100 rows and match only the
// exact name.
export const MAX_SEARCH_LIMIT = 500
const QUERY_PROPERTY = {
  __query__: { type: 'string', description: 'Part of a name, in any language it was entered in' },
}
const PAGING_PROPERTIES = {
  __limit__: { type: 'number', description: `Rows per page (default 100, max ${MAX_SEARCH_LIMIT})` },
  __offset__: { type: 'number', description: 'Rows to skip, for the next page' },
}

// Item 3.32: which source a row was read from, and exactly where in it.
const SOURCE_SIGNAL_PROPERTIES = {
  __raw_file_id__: { type: 'string', description: 'The raw_file this row was read from' },
  __source_location__: { type: 'string', description: 'Where in that source, e.g. "sheet Quotes, row 12" or "section 2"' },
  __full_result__: { type: 'boolean', description: 'Return the whole stored change record instead of ids and status' },
}

const WRITE_SIGNAL_PROPERTIES = {
  ...CONFIDENCE_SIGNAL_PROPERTIES,
  ...PROVENANCE_SIGNAL_PROPERTIES,
  ...IDEMPOTENCY_SIGNAL_PROPERTIES,
  ...SOURCE_SIGNAL_PROPERTIES,
}

// One tool per (entity type, operation). Regenerated by calling this
// again — nothing here is cached or written down, so registering a new
// entity type (1.2) makes its tools appear with no code change.
export async function generateToolDefinitions(catalog: Catalog): Promise<ToolDefinition[]> {
  const entityTypeKeys = await catalog.listEntityTypes()
  const tools: ToolDefinition[] = []

  for (const entityTypeKey of entityTypeKeys) {
    const entityType = await catalog.getEntityType(entityTypeKey)
    if (!entityType) continue

    const properties: ToolDefinition['inputSchema']['properties'] = {}
    const required: string[] = []
    const riskTiers: Record<string, 'auto' | 'confirm'> = {}
    for (const field of entityType.fields) {
      properties[field.key] = { ...jsonSchemaType(field), description: fieldDescription(field) }
      if (field.required) required.push(field.key)
      riskTiers[field.key] = field.riskTier
    }

    const named = entityType.fields.some((f) => NAME_FIELD_KEYS.has(f.key))
    const label = `${entityType.name.en} / ${entityType.name.zh}`

    tools.push({
      name: `create_${entityTypeKey}`,
      entityTypeKey,
      operation: 'create',
      description: `Create a new ${label}.`,
      inputSchema: { type: 'object', properties: { ...properties, ...WRITE_SIGNAL_PROPERTIES }, required },
      riskTiers: { [`__create__`]: entityType.createRiskTier },
    })
    tools.push({
      name: `read_${entityTypeKey}`,
      entityTypeKey,
      operation: 'read',
      description: `Read one ${label} by id.`,
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    })
    tools.push({
      name: `update_${entityTypeKey}`,
      entityTypeKey,
      operation: 'update',
      description: `Update fields on an existing ${label}. Pass null to clear one.`,
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, ...properties, ...WRITE_SIGNAL_PROPERTIES },
        required: ['id'],
      },
      riskTiers,
    })
    tools.push({
      name: `search_${entityTypeKey}`,
      entityTypeKey,
      operation: 'search',
      description: `Find ${label} rows matching all given field values. Returns \`total\` (how many match in all) and one page of \`rows\`; if total is larger, call again with __offset__. \`names\` on a row says what its ids refer to.`,
      inputSchema: { type: 'object', properties: { ...properties, ...(named ? QUERY_PROPERTY : {}), ...PAGING_PROPERTIES }, required: [] },
    })
  }

  return tools
}
