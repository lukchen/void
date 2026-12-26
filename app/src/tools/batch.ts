import { z } from 'zod'
import { Writer, WriterError } from '../writer/service.js'
import { writeRegistry } from '../writer/registry.js'
import {
  attachProvenance,
  coerceFieldTypes,
  extractConfidenceSignal,
  extractIdempotencySignal,
  extractProvenanceSignal,
} from './execute.js'
import type { ToolContext } from './execute.js'
import type { ToolDefinition } from './generate.js'
import { ToolError } from './execute.js'

// Item 3.2: the actual low-friction ingestion mechanism. One fixed tool,
// not generated per entity type — a batch of rows is the same shape
// whether it came from a parsed CSV or a photo an AI read off an invoice,
// so there is exactly one tool for both, not one per source format.
const batchCreateInput = z.object({
  entity_type_key: z.string(),
  raw_file_id: z.string().optional(),
  rows: z.array(z.record(z.string(), z.unknown())).min(1),
})

export interface BatchRowResult {
  index: number
  status: 'approved' | 'pending' | 'error'
  rowId?: string
  error?: string
}

// Listed in `GET /tools` alongside the generated ones (src/index.ts) —
// discoverable the same way, even though nothing here comes from the
// catalog the way create/read/update/search do.
export const BATCH_CREATE_TOOL_DEFINITION: ToolDefinition = {
  name: 'batch_create',
  entityTypeKey: '*',
  operation: 'create',
  description:
    'Create many rows of one entity type in a single call, each proposed through the Writer exactly as a single create_<entity_type> call would. Optionally attributes every row to one raw_file_id (item 3.1), or a row can set its own __entered_by__ (item 3.8) — either way, a row that does not already set its own provenance_id gets one created automatically, if that entity type has a provenance_id field.',
  inputSchema: {
    type: 'object',
    properties: {
      entity_type_key: { type: 'string', description: 'Which entity type every row in this batch is (e.g. "ingredient")' },
      raw_file_id: { type: 'string', description: 'Optional: the raw_file (item 3.1) every row in this batch was read from' },
      rows: {
        type: 'array',
        description:
          'One object per row, keyed the same way create_<entity_type> expects. May also set __low_confidence__/__confidence_note__ (item 3.4), __entered_by__ (item 3.8), or __idempotency_key__ (item 3.17).',
      },
    },
    required: ['entity_type_key', 'rows'],
  },
}

// A row that fails (a bad value, a missing required column) is reported,
// not thrown — one bad row must never take down the other 49 (3.2's own
// acceptance criterion).
export async function executeBatchCreate(ctx: ToolContext, input: Record<string, unknown>): Promise<BatchRowResult[]> {
  const parsed = batchCreateInput.parse(input)
  const entityTypeKey = parsed.entity_type_key

  if (!(entityTypeKey in writeRegistry)) {
    throw new ToolError(`batch_create only supports core-table entity types; "${entityTypeKey}" is not one`)
  }
  const entityType = await ctx.catalog.getEntityType(entityTypeKey)
  if (!entityType) throw new ToolError(`no entity type "${entityTypeKey}" in the catalog`)

  const writer = new Writer(ctx.db, ctx.tenantId, ctx.catalog)

  const results: BatchRowResult[] = []
  for (let index = 0; index < parsed.rows.length; index++) {
    const row = parsed.rows[index] as Record<string, unknown>
    try {
      // Item 3.4: a batch row can carry its own confidence signal, same
      // as a single create_<entity_type> call — one OCR'd row out of 50
      // being uncertain shouldn't force the whole batch to pending, nor
      // should it quietly auto-approve.
      const { rest: afterConfidence, lowConfidence, confidenceNote } = extractConfidenceSignal(row)
      // Item 3.8: a row can also carry its own __entered_by__ — a batch
      // doesn't have to be entirely raw-file-sourced or entirely manual.
      // attachProvenance prefers raw_file_id (the whole batch's source)
      // over a row's own enteredBy, same precedence as a single call.
      const { rest: afterProvenance, enteredBy } = extractProvenanceSignal(afterConfidence)
      // Item 3.17: a row can carry its own retry key too — a dropped
      // connection partway through a batch shouldn't force resubmitting
      // the whole thing to risk duplicating the rows that did land.
      const { rest, idempotencyKey } = extractIdempotencySignal(afterProvenance)
      const patch = await attachProvenance(writer, entityType, coerceFieldTypes(entityType.fields, rest), {
        rawFileId: parsed.raw_file_id,
        locator: `row ${index + 1}`,
        enteredBy,
      })

      const record = await writer.propose({
        entityTypeKey,
        operation: 'create',
        patch,
        proposedBy: parsed.raw_file_id ? (ctx.actorId ?? 'ai') : (enteredBy ?? ctx.actorId ?? 'ai'),
        lowConfidence,
        confidenceNote,
        idempotencyKey,
      })
      results.push({ index, status: record.status as 'approved' | 'pending', rowId: record.rowId })
    } catch (error) {
      const message = error instanceof WriterError || error instanceof Error ? error.message : String(error)
      results.push({ index, status: 'error', error: message })
    }
  }
  return results
}
