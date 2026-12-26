import { eq } from 'drizzle-orm'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Catalog } from '../catalog/service.js'
import { businesses } from '../db/business-schema.js'
import { db, pool } from '../db/client.js'
import { LocalAiSetupError } from './local-ai.js'
import { McpSessionError, resolveMcpSession } from './session.js'
import { createMcpServer } from './server.js'

// `npm run mcp` — what an AI desktop app on the same computer (Claude
// Desktop, say) spawns as a subprocess and talks to over stdio. The actual
// token-vs-local-mode decision lives in session.ts, so it's testable
// without executing this script (this file calls `await main()` at
// import time, including `process.exit`, so it can't itself be imported
// by a test).
async function main() {
  let session: { tenantId: string; actorId: string }
  try {
    session = await resolveMcpSession(db, process.env.VOID_API_TOKEN)
  } catch (error) {
    if (error instanceof McpSessionError || error instanceof LocalAiSetupError) {
      console.error(error.message)
      process.exit(1)
    }
    throw error
  }

  const { tenantId, actorId } = session
  const catalog = new Catalog(db, tenantId)
  const server = createMcpServer({ db, pool, tenantId, catalog, actorId })
  await server.connect(new StdioServerTransport())

  // Item 3.19: "shows 'connected' once the AI has called in" — Settings
  // (a separate HTTP process) can only learn this by reading it back from
  // the database; reaching this line already means a real MCP client
  // completed the stdio handshake, not just that this process started.
  // Only meaningful for the local-mode path, but harmless to set either
  // way — a token-authenticated AI connecting to this same business
  // counts as "the AI has called in" too.
  await db.update(businesses).set({ localAiLastConnectedAt: new Date() }).where(eq(businesses.id, tenantId))
}

await main()
