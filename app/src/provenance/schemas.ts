import { z } from 'zod'

// Single definition per rule 2, same pattern as src/catalog/schemas.ts.

export const rawFileInput = z.object({
  kind: z.string().min(1),
  originalName: z.string().min(1),
  mimeType: z.string().min(1),
  content: z.instanceof(Buffer),
  supersedesId: z.string().uuid().optional(),
})
export type RawFileInput = z.infer<typeof rawFileInput>

export const manualProvenanceInput = z.object({
  enteredBy: z.string().min(1),
  note: z.string().min(1).optional(),
})
export type ManualProvenanceInput = z.infer<typeof manualProvenanceInput>

export const rawFileProvenanceInput = z.object({
  rawFileId: z.string().uuid(),
  locator: z.string().min(1),
  note: z.string().min(1).optional(),
})
export type RawFileProvenanceInput = z.infer<typeof rawFileProvenanceInput>
