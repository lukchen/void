import { resolveApiToken } from '../auth/token-service.js'
import type { Executor } from '../business/service.js'
import { isLocalMode } from '../local-mode.js'
import { resolveLocalAiTenant } from './local-ai.js'

// An expected, instructive failure to start — stdio.ts prints `.message`
// and exits, same treatment for every case here regardless of which one
// fired.
export class McpSessionError extends Error {}

// Item 3.17 + 3.19: what business and actor a stdio MCP connection acts
// as. A token, when given, always wins (same precedence as the HTTP
// layer's Bearer-over-cookie rule) — local mode or not, a connection
// pointed at a specific business by token is still that token's. Without
// one, this only succeeds at all when local mode is on: "no login" (3.18)
// extends to "no token" for this one connection, nothing else.
export async function resolveMcpSession(db: Executor, token: string | undefined): Promise<{ tenantId: string; actorId: string }> {
  if (token) {
    const resolved = await resolveApiToken(db, token)
    if (!resolved) throw new McpSessionError('VOID_API_TOKEN is invalid or revoked.')
    return { tenantId: resolved.tenantId, actorId: `token:${resolved.tokenId}` }
  }

  if (!isLocalMode) {
    throw new McpSessionError(
      'VOID_API_TOKEN is not set. Create one with the owner\'s session (POST /tokens, item 3.9) and set it in this MCP server\'s config. ' +
        '(Only skipped automatically when HOST is loopback and the database is on this machine.)',
    )
  }

  const { tenantId } = await resolveLocalAiTenant(db)
  // Item 3.19: "it still can never approve, reject or undo" — there is no
  // approve/reject/undo tool on either MCP or HTTP surface, enforced by
  // the Writer itself (rule 8), not by anything this actorId does. A
  // fixed literal rather than `token:<id>`/`user:<id>` — there is no
  // token or logged-in user behind this connection to name.
  return { tenantId, actorId: 'local-ai' }
}
