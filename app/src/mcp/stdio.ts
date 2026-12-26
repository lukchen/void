import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { resolveApiToken } from '../auth/token-service.js'
import { Catalog } from '../catalog/service.js'
import { db, pool } from '../db/client.js'
import { createMcpServer } from './server.js'

// `npm run mcp` — what an AI desktop app on the same computer (Claude
// Desktop, say) spawns as a subprocess and talks to over stdio. Item
// 3.17: "authenticated with a 3.9 token, so the business is fixed by the
// token and never chosen by the AI" — VOID_API_TOKEN is the only
// configuration this needs; everything else comes from the same
// DATABASE_URL the main server uses.
async function main() {
  const token = process.env.VOID_API_TOKEN
  if (!token) {
    console.error(
      'VOID_API_TOKEN is not set. Create one with the owner\'s session (POST /tokens, item 3.9) and set it in this MCP server\'s config.',
    )
    process.exit(1)
  }

  const resolved = await resolveApiToken(db, token)
  if (!resolved) {
    console.error('VOID_API_TOKEN is invalid or revoked.')
    process.exit(1)
  }

  const catalog = new Catalog(db, resolved.tenantId)
  const server = createMcpServer({
    db,
    pool,
    tenantId: resolved.tenantId,
    catalog,
    actorId: `token:${resolved.tokenId}`,
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
}

await main()
