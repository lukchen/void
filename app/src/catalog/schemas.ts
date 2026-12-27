import { z } from 'zod'

// Single definition per rule 2: runtime validation and TS types both derive
// from these. Nothing in src/catalog/service.ts re-declares a shape here.

export const bilingualText = z.object({
  zh: z.string().min(1),
  en: z.string().min(1),
})
export type BilingualText = z.infer<typeof bilingualText>

const bilingualDescription = z
  .object({
    zh: z.string().min(1).optional(),
    en: z.string().min(1).optional(),
  })
  .optional()

export const catalogKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'catalog keys are snake_case ASCII, e.g. "pickled_radish_batch"')

export const unitInput = z.object({
  key: catalogKey,
  name: bilingualText,
  description: bilingualDescription,
})
export type UnitInput = z.infer<typeof unitInput>

export const riskTier = z.enum(['auto', 'confirm'])
export type RiskTier = z.infer<typeof riskTier>

export const entityTypeInput = z.object({
  key: catalogKey,
  name: bilingualText,
  description: bilingualDescription,
  // Rule 8's risk tier for *creating* a row of this type, as catalog
  // data rather than an `if` in the writer. Defaults to 'auto' ("adding a
  // new ingredient may auto-approve").
  createRiskTier: riskTier.default('auto'),
})
// z.input, not z.infer — see the note on FieldInput below.
export type EntityTypeInput = z.input<typeof entityTypeInput>

// 'binary' (item 3.1): a field whose value travels as a base64 string over
// the JSON tool interface and is stored as actual bytes (a `bytea` column)
// — coerced in src/tools/execute.ts, the one place that already does this
// for 'date' fields, rather than pushing base64 decoding onto every caller.
// 'array' (item 3.22): a list of text values (a Postgres `text[]` column,
// e.g. ingredient.allergens) — distinct from 'json' (an unshaped jsonb blob
// a feature block defines its own structure for) so the generated tool
// schema and src/tools/validate.ts can actually require a list instead of
// silently accepting whatever JSON shape shows up.
export const fieldType = z.enum(['string', 'number', 'date', 'boolean', 'ref', 'json', 'binary', 'array'])
export type FieldType = z.infer<typeof fieldType>

export const fieldInput = z
  .object({
    entityTypeKey: catalogKey,
    key: catalogKey,
    type: fieldType,
    unitKey: catalogKey.optional(),
    refEntityTypeKey: catalogKey.optional(),
    required: z.boolean().default(false),
    // Rule 8's risk tier for *updating* this field ("changing a price,
    // changing allergens... always requires explicit human confirmation").
    riskTier: riskTier.default('auto'),
    name: bilingualText,
    description: bilingualDescription,
  })
  .refine((field) => field.type !== 'ref' || field.refEntityTypeKey !== undefined, {
    message: 'a "ref" field needs refEntityTypeKey',
    path: ['refEntityTypeKey'],
  })
// z.input, not z.infer: `required` has a default, so callers may omit it.
// (z.infer resolves to the post-default output type, which would make
// `required` look mandatory to callers even though .parse() fills it in.)
export type FieldInput = z.input<typeof fieldInput>

export const relationInput = z.object({
  key: catalogKey,
  fromEntityTypeKey: catalogKey,
  toEntityTypeKey: catalogKey,
  name: bilingualText,
  description: bilingualDescription,
})
export type RelationInput = z.infer<typeof relationInput>
