import { z } from 'zod'
import { decimalString } from '../blocks/unit-conversion.js'
import { catalogKey } from '../catalog/schemas.js'

// Single definition per rule 2, same pattern as src/catalog/schemas.ts.

// Item 3.4: a per-call signal from whoever/whatever is proposing this
// write — can only ever push the resolved risk tier *toward* `confirm`,
// never relax a field the catalog already marks `confirm` down to `auto`
// (see writer/service.ts's resolveRiskTier). `confidenceNote` is free text
// for a human reviewing `pending` (e.g. "OCR confidence 42%"); it carries
// no weight of its own — only `lowConfidence` affects the risk tier.
const confidenceSignal = {
  lowConfidence: z.boolean().optional(),
  confidenceNote: z.string().optional(),
}

// Item 3.32: this row refers to one that is itself waiting for approval,
// so it cannot exist before that one does.
const dependencySignal = {
  dependsOnPending: z.boolean().optional(),
}

// Item 3.17: "creating the same record twice after a timeout must be
// safe" — see writer-schema.ts's own comment on `idempotencyKey`.
const idempotencySignal = {
  idempotencyKey: z.string().min(1).optional(),
}

export const proposeCreateInput = z.object({
  entityTypeKey: catalogKey,
  operation: z.literal('create'),
  rowId: z.string().uuid().optional(),
  patch: z.record(z.string(), z.unknown()),
  proposedBy: z.string().min(1),
  ...confidenceSignal,
  ...idempotencySignal,
  ...dependencySignal,
})
export type ProposeCreateInput = z.input<typeof proposeCreateInput>

export const proposeUpdateInput = z.object({
  entityTypeKey: catalogKey,
  operation: z.literal('update'),
  rowId: z.string().uuid(),
  patch: z.record(z.string(), z.unknown()),
  proposedBy: z.string().min(1),
  ...confidenceSignal,
  ...idempotencySignal,
  ...dependencySignal,
})
export type ProposeUpdateInput = z.input<typeof proposeUpdateInput>

export const proposeInput = z.discriminatedUnion('operation', [proposeCreateInput, proposeUpdateInput])
export type ProposeInput = z.input<typeof proposeInput>

// Item 3.13: "approve and reject... several selected together".
export const bulkIdsInput = z.object({
  ids: z.array(z.string().uuid()).min(1).max(1000),
})

// Item 3.33: approving several first prices at once. `confirmed` is the
// owner's explicit yes after seeing them together (rule 8); a request
// without it is refused.
export const approveFirstPricesInput = bulkIdsInput.extend({ confirmed: z.literal(true) })

// Item 3.42: correcting numbers of a change that is still waiting.
export const reviseInput = z.object({ values: z.record(catalogKey, decimalString).refine((values) => Object.keys(values).length > 0) })
export type ReviseInput = z.infer<typeof reviseInput>
export type BulkIdsInput = z.input<typeof bulkIdsInput>
