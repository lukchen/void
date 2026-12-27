import { deriveQuotePrice, QUOTE_PRICE_FIELDS } from '../blocks/pack-price.js'

// Fields calculated from others of the same row, for every writer alike
// (the form, the AI, a batch). `reads` are the fields to load from the
// stored row on an update; the calculation itself is a block.
export const DERIVED_FIELDS: Record<
  string,
  { reads: string[]; derive: (patch: Record<string, unknown>, current?: Record<string, unknown>) => Record<string, unknown> }
> = {
  quote: { reads: QUOTE_PRICE_FIELDS, derive: deriveQuotePrice },
}
