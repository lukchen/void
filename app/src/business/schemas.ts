import { z } from 'zod'

// Item 3.11: creating a new business — the owner-facing equivalent of
// `npm run business:create`/`initialiseBusiness`, but for a user who
// already has a Void login and is adding a second business they own,
// entirely from the UI, rather than bootstrapping the very first one.
// `defaultLanguage` is a plain string, not limited to the web shell's own
// zh/en (rule 11: a business's content language is independent of which
// languages the UI chrome happens to support today — see users.locale in
// auth/schemas.ts for that narrower, UI-only choice).
export const createBusinessInput = z.object({
  businessName: z.string().min(1),
  timezone: z.string().min(1),
  defaultLanguage: z.string().min(1).optional(),
  currency: z.string().min(1).optional(),
  storeName: z.string().min(1),
  storeTimezone: z.string().min(1).optional(),
  storeAddress: z.string().optional(),
})
export type CreateBusinessInput = z.infer<typeof createBusinessInput>

// Partial: "create and edit a business: name, currency, timezone,
// default language" — any subset of these, not a full replace.
export const updateBusinessInput = z
  .object({
    name: z.string().min(1),
    timezone: z.string().min(1),
    defaultLanguage: z.string().min(1),
    currency: z.string().min(1),
  })
  .partial()
export type UpdateBusinessInput = z.infer<typeof updateBusinessInput>

// Item 3.11: "add... members". No invite email in v1 (same constraint
// 3.9 already accepted for password resets) — if this email has no Void
// account yet, the owner is creating one here and must set its initial
// password themselves (same shape as `business:create`'s own
// ownerEmail/ownerPassword); if the email already has an account (the
// same person is already a member of another business — 3.6 confirmed
// this is a real case), `password` is simply ignored and the existing
// user is added to this business under the given role.
export const addMemberInput = z.object({
  email: z.string().email(),
  role: z.enum(['owner', 'staff']),
  password: z.string().min(1).optional(),
  name: z.string().optional(),
})
export type AddMemberInput = z.infer<typeof addMemberInput>

export const updateMemberRoleInput = z.object({
  role: z.enum(['owner', 'staff']),
})
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleInput>
