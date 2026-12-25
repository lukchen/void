import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { runCalculationBlock } from '../features/calculation.js'
import { outputs } from '../db/schema.js'

type Database = NodePgDatabase<Record<string, unknown>>

export class OutputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OutputError'
  }
}

export type OutputRecord = typeof outputs.$inferSelect

// No row_field/row_param like the View block's (2.7) calculation specs:
// an Output has no "row" to read one from. Every param a calculation
// needs comes straight from the caller's own `values` at render time —
// runCalculationBlock's own Zod schema picks out what it needs and
// ignores the rest, so the whole `values` record can be passed through
// as-is rather than hand-mapping each block's params.
const outputCalculationSpec = z.object({
  block_key: z.string().min(1),
  output_key: z.string().min(1),
  result_field: z.string().min(1),
})

export async function loadOutput(db: Database, tenantId: string, key: string): Promise<OutputRecord> {
  const [row] = await db
    .select()
    .from(outputs)
    .where(and(eq(outputs.tenantId, tenantId), eq(outputs.key, key)))
    .limit(1)
  if (!row) throw new OutputError(`no output "${key}"`)
  return row
}

// Substitutes every `{{key}}` token with String(values[key]) — a fixed
// mechanism, not a general templating engine (plan.md's "over-abstracted
// blocks" warning again): no loops, conditionals or expressions, because
// nothing here needs them yet. A placeholder with no matching value is a
// hard error rather than silently rendering "undefined" or leaving the
// token in place — rendering is meant to be deterministic and testable
// (same inputs, same output), and a silent gap would defeat that.
function substitute(template: string, values: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    if (!(key in values)) throw new OutputError(`no value for placeholder "${match}"`)
    return String(values[key])
  })
}

// Renders a stored Output's template against the given values, first
// running each attached Calculation block (2.5) and folding its result
// into the same values record under `output_key` — so a calculation's
// result is just another placeholder by the time substitution runs.
// Always reads the Output's *current* definition and whatever the
// Calculation blocks return *right now* (rule 6 doesn't apply here: an
// Output's own template isn't a value recorded on a past order).
export async function renderOutput(db: Database, tenantId: string, key: string, values: Record<string, unknown>): Promise<string> {
  const output = await loadOutput(db, tenantId, key)
  const calculations = z.array(outputCalculationSpec).parse(output.calculations)

  let allValues = values
  for (const calc of calculations) {
    const result = (await runCalculationBlock(db, tenantId, calc.block_key, allValues)) as Record<string, unknown>
    allValues = { ...allValues, [calc.output_key]: result[calc.result_field] }
  }

  return substitute(output.template, allValues)
}
