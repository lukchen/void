import { z } from 'zod'
import { setLocaleInput } from '../auth/schemas.js'

// Item 3.18: "first run asks one question: the restaurant's name" — the
// owner only ever types `businessName`. `storeName`/`timezone` are still
// sent (createBusinessWithFirstStore needs them), just computed by the
// frontend from defaults ("主店"/"Main store", the browser's own
// timezone) rather than asked for; `defaultLanguage` follows the
// browser's detected UI language too ("follow the browser's language") —
// the same locale enum /me/locale already validates against (rule 2:
// define once in Zod), since this also becomes the new local owner's own
// `users.locale`, not just the business's.
export const setupInput = z.object({
  businessName: z.string().min(1),
  storeName: z.string().min(1),
  timezone: z.string().min(1),
  defaultLanguage: setLocaleInput.shape.locale.optional(),
})
export type SetupInput = z.infer<typeof setupInput>
