import { Hono } from 'hono'
import { env } from './env.js'

export const app = new Hono()

app.get('/health', (c) => c.json({ ok: true }))

if (import.meta.url === `file://${process.argv[1]}`) {
  const { serve } = await import('@hono/node-server')
  serve({ fetch: app.fetch, port: env.PORT })
  console.log(`listening on :${env.PORT}`)
}
