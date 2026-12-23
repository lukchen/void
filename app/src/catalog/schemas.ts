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

export const entityTypeInput = z.object({
  key: catalogKey,
  name: bilingualText,
  description: bilingualDescription,
})
export type EntityTypeInput = z.infer<typeof entityTypeInput>

export const fieldType = z.enum(['string', 'number', 'date', 'boolean', 'ref'])
export type FieldType = z.infer<typeof fieldType>

export const fieldInput = z
  .object({
    entityTypeKey: catalogKey,
    key: catalogKey,
    type: fieldType,
    unitKey: catalogKey.optional(),
    refEntityTypeKey: catalogKey.optional(),
    required: z.boolean().default(false),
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
