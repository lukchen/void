import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { rawFiles } from '../db/schema.js'
import { executeTool, type ToolContext, ToolError } from './execute.js'
import type { ToolDefinition } from './generate.js'
import { createRecords, type RecordResult } from './records.js'

// Item 3.2: the actual low-friction ingestion mechanism. Fixed tools, not
// generated per entity type — a batch of rows is the same shape whether it
// came from a parsed CSV or a photo an AI read off an invoice. Item 3.32
// adds the several-types form; both are src/tools/records.ts underneath.

export const batchRow = z.record(z.string(), z.unknown())
// Item 3.32: "a source can be a link with a title". Given a url already
// stored for this business, that same source is reused.
const sourceLink = z.object({ title: z.string().min(1), url: z.string().url() })

export const sourceInput = z.object({ raw_file_id: z.string().optional(), source_link: sourceLink.optional() })

const batchCreateInput = sourceInput.extend({
  entity_type_key: z.string(),
  rows: z.array(batchRow).min(1),
})

const createRecordsInput = sourceInput.extend({
  groups: z.array(z.object({ entity_type_key: z.string(), rows: z.array(batchRow).min(1) })).min(1),
  all_or_nothing: z.boolean().default(true),
})

export type BatchRowResult = Omit<RecordResult, 'entityTypeKey'>

const ROW_FORMAT =
  'Each row is keyed the same way create_<entity_type> expects. A field that refers to another row (e.g. ingredient_id) takes an id, an exact name in either language, or "@key" for a row of this call that set __key__; a name that matches several rows is an error listing them. A row may also set __source_location__ (where in the source it is, e.g. "sheet Quotes, row 12"), __low_confidence__/__confidence_note__, __entered_by__ and __idempotency_key__.'

export const SOURCE_PROPERTIES = {
  raw_file_id: { type: 'string', description: 'Optional: the raw_file every row was read from. A single row can override it with __raw_file_id__' },
  source_link: {
    type: 'object',
    description: 'Optional, instead of raw_file_id: { "title", "url" } of the online document every row was read from (Google Drive or any other). The owner opens it from each row',
  },
}

export const BATCH_CREATE_TOOL_DEFINITION: ToolDefinition = {
  name: 'batch_create',
  entityTypeKey: '*',
  operation: 'create',
  description: `Create many rows of one entity type in a single call, each on its own: a bad row is reported and the others are still created. ${ROW_FORMAT}`,
  inputSchema: {
    type: 'object',
    properties: {
      entity_type_key: { type: 'string', description: 'Which entity type every row in this batch is (e.g. "ingredient")' },
      ...SOURCE_PROPERTIES,
      rows: { type: 'array', description: 'The rows', items: { type: 'object' } },
    },
    required: ['entity_type_key', 'rows'],
  },
}

export const CREATE_RECORDS_TOOL_DEFINITION: ToolDefinition = {
  name: 'create_records',
  entityTypeKey: '*',
  operation: 'create',
  description: `Create related rows of several entity types in one call, all or nothing: a recipe together with its lines, a supplier with its quotes. Rows can be in any order. If any row is wrong nothing is created and every problem is listed. ${ROW_FORMAT} Example: groups: [{entity_type_key: "recipe", rows: [{name_en: "Tea egg", yield_qty: "15", yield_unit: "each"}]}, {entity_type_key: "recipe_line", rows: [{recipe_id: "Tea egg", ingredient_id: "egg", quantity: "15", unit: "each"}]}]`,
  inputSchema: {
    type: 'object',
    properties: {
      ...SOURCE_PROPERTIES,
      groups: { type: 'array', description: 'One { "entity_type_key", "rows" } per entity type', items: { type: 'object' } },
      all_or_nothing: { type: 'boolean', description: 'Default true. false creates the rows that are fine and reports the rest' },
    },
    required: ['groups'],
  },
}

export async function resolveSource(ctx: ToolContext, input: z.infer<typeof sourceInput>): Promise<string | undefined> {
  if (!input.source_link) return input.raw_file_id
  if (input.raw_file_id) throw new ToolError('give either raw_file_id or source_link, not both')
  const { title, url } = input.source_link
  const [existing] = await ctx.db
    .select({ id: rawFiles.id })
    .from(rawFiles)
    .where(and(eq(rawFiles.tenantId, ctx.tenantId), eq(rawFiles.url, url)))
    .limit(1)
  if (existing) return existing.id
  const created = (await executeTool(ctx, 'create_raw_file', { kind: 'link', original_name: title, mime_type: 'text/uri-list', url })) as { rowId: string }
  return created.rowId
}

export function parseInput<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (parsed.success) return parsed.data
  throw new ToolError(parsed.error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; '))
}

export async function executeBatchCreate(ctx: ToolContext, input: Record<string, unknown>): Promise<BatchRowResult[]> {
  const parsed = parseInput(batchCreateInput, input)
  const results = await createRecords(
    ctx,
    parsed.rows.map((r) => ({ entityTypeKey: parsed.entity_type_key, row: r })),
    { rawFileId: await resolveSource(ctx, parsed), allOrNothing: false },
  )
  return results.map(({ entityTypeKey: _, ...result }) => result)
}

export async function executeCreateRecords(ctx: ToolContext, input: Record<string, unknown>) {
  const parsed = parseInput(createRecordsInput, input)
  const rows = await createRecords(
    ctx,
    parsed.groups.flatMap((group) => group.rows.map((r) => ({ entityTypeKey: group.entity_type_key, row: r }))),
    { rawFileId: await resolveSource(ctx, parsed), allOrNothing: parsed.all_or_nothing },
  )
  const count = (status: RecordResult['status']) => rows.filter((r) => r.status === status).length
  return { created: count('approved'), pending: count('pending'), failed: count('error'), notCreated: count('not_created'), rows }
}
