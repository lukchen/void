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
