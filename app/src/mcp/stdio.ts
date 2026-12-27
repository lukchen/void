import { eq } from 'drizzle-orm'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Catalog } from '../catalog/service.js'
import { businesses } from '../db/business-schema.js'
import { db, pool } from '../db/client.js'
import { createDatabaseCheck } from '../db/migration-state.js'
import type { ToolContext } from '../tools/execute.js'
import { McpSessionError, resolveMcpSession } from './session.js'
import { createMcpServer } from './server.js'

// `npm run mcp` — what an AI desktop app on the same computer (Claude
// Desktop, say) spawns as a subprocess and talks to over stdio. The actual
// token-vs-local-mode decision lives in session.ts, so it's testable
// without executing this script (this file calls `await main()` at
// import time, including `process.exit`, so it can't itself be imported
// by a test).
const TOOL_LIST_CHECK_MS = 5000

async function main() {
  // A dropped idle connection (Postgres restarted) must not end a process
  // that is meant to outlive it; the next call simply reconnects.
  pool.on('error', (error) => console.error('database connection lost:', error.message))

  const assertDatabaseCurrent = createDatabaseCheck(pool)
  let announcedTenantId: string | null = null
  // Item 3.30: resolved again for every call.
  const resolveContext = async (): Promise<ToolContext> => {
    // Item 3.46: before anything reads a table the old database may lack.
    await assertDatabaseCurrent()
    const { tenantId, actorId } = await resolveMcpSession(db, process.env.VOID_API_TOKEN)
    // Item 3.19: "shows 'connected' once the AI has called in" — Settings
    // (a separate HTTP process) can only learn this from the database. Once
    // per business, not per call.
    if (tenantId !== announcedTenantId) {
      announcedTenantId = tenantId
      await db.update(businesses).set({ localAiLastConnectedAt: new Date() }).where(eq(businesses.id, tenantId))
    }
    return { db, pool, tenantId, catalog: new Catalog(db, tenantId), actorId }
  }

  try {
    await resolveContext()
  } catch (error) {
    // A wrong or missing token never fixes itself — refuse to start. Not
    // being set up yet does: start anyway and explain on each call.
    if (error instanceof McpSessionError) {
      console.error(error.message)
      process.exit(1)
    }
    console.error(error instanceof Error ? error.message : error)
  }

  const server = createMcpServer(resolveContext)
  await server.connect(new StdioServerTransport())

  // The AI app only re-reads the tool list when told to. It started with a
  // short one if Void wasn't set up yet, so tell it once a business appears
  // (or the chosen one changes) — nobody has to restart anything.
  let listedTenantId = announcedTenantId as string | null
  const watcher = setInterval(async () => {
    const tenantId = await resolveContext().then((ctx) => ctx.tenantId, () => null)
    if (tenantId === null || tenantId === listedTenantId) return
    listedTenantId = tenantId
    await server.sendToolListChanged().catch(() => undefined)
  }, TOOL_LIST_CHECK_MS)
  // The AI app closing its end is this process's cue to finish; stopping
  // the check lets the database pool go idle and the process exit.
  process.stdin.once('end', () => clearInterval(watcher))
  process.stdin.once('close', () => clearInterval(watcher))
}

await main()
