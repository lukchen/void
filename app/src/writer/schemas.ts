import { z } from 'zod'
import { catalogKey } from '../catalog/schemas.js'

// Single definition per rule 2, same pattern as src/catalog/schemas.ts.

export const proposeCreateInput = z.object({
  entityTypeKey: catalogKey,
  operation: z.literal('create'),
  rowId: z.string().uuid().optional(),
  patch: z.record(z.string(), z.unknown()),
  proposedBy: z.string().min(1),
})
export type ProposeCreateInput = z.input<typeof proposeCreateInput>

export const proposeUpdateInput = z.object({
  entityTypeKey: catalogKey,
  operation: z.literal('update'),
  rowId: z.string().uuid(),
  patch: z.record(z.string(), z.unknown()),
  proposedBy: z.string().min(1),
})
export type ProposeUpdateInput = z.input<typeof proposeUpdateInput>

export const proposeInput = z.discriminatedUnion('operation', [proposeCreateInput, proposeUpdateInput])
export type ProposeInput = z.input<typeof proposeInput>
