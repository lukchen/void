import 'dotenv/config'
import { z } from 'zod'

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().int().positive().default(3000),
  // Item 3.9: "the server listens on 127.0.0.1 by default; other
  // interfaces are an explicit setting" — there's no auth on the TCP
  // listener itself, only on the HTTP layer above it, so binding wider
  // than loopback has to be something a deployer opts into, not the
  // default.
  HOST: z.string().min(1).default('127.0.0.1'),
  // Item 1.7 — entity resolution needs real cross-lingual embeddings
  // (牛腩 ↔ "beef brisket" share no characters); OpenAI is the provider
  // decided on 2026-12-25 (plan/history.md). Optional here — most of the
  // app (migrations, every other test) has no reason to need it — src/
  // vector/service.ts throws its own clear error if it's missing exactly
  // when something tries to call OpenAI without it. Preprocessed because
  // an unset env var doesn't always arrive as `undefined` — CI's runner
  // presents it as `""` even though the workflow never sets it — and `""`
  // should mean "not provided" here just as much as `undefined` does.
  OPENAI_API_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(1).optional()),
})

export const env = envSchema.parse(process.env)
