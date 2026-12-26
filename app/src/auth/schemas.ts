import { z } from 'zod'

export const loginInput = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})
export type LoginInput = z.infer<typeof loginInput>

export const createApiTokenInput = z.object({
  name: z.string().min(1).optional(),
})
export type CreateApiTokenInput = z.infer<typeof createApiTokenInput>

// Item 3.10: the two languages the web shell supports — rule 11 ("all
// user-visible text is translatable from day one") without yet claiming
// to support every language a business might want.
export const setLocaleInput = z.object({
  locale: z.enum(['zh', 'en']),
})
export type SetLocaleInput = z.infer<typeof setLocaleInput>
