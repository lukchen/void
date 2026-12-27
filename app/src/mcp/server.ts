import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { eq } from 'drizzle-orm'
import { businesses } from '../db/business-schema.js'
import { DatabaseBehindError } from '../db/migration-state.js'
import { executeTool, ToolError, type ToolContext } from '../tools/execute.js'
import { FIXED_TOOL_DEFINITIONS } from '../tools/fixed.js'
import { generateToolDefinitions } from '../tools/generate.js'
import { buildRawFileContent } from './file-content.js'
import { generateConnectionGuide } from './guide.js'
import { LocalAiSetupError } from './local-ai.js'
import { McpSessionError } from './session.js'

function isRawFileReadResult(name: string, result: unknown): result is { mimeType: unknown; content: unknown } {
  return name === 'read_raw_file' && typeof result === 'object' && result !== null
}

const GUIDE_URI = 'void://guide'

// Item 3.17: "an MCP adapter over the existing tool definitions and
// executor — a thin layer, not a second implementation". Every tool,
// risk tier and error is identical to the HTTP surface (src/index.ts)
// because both call the exact same generateToolDefinitions/executeTool —
// this file only translates between MCP's request/response shapes and
// those two functions, nothing about what a tool does lives here.
//
// Item 3.30: which business a call acts on is resolved per call, not once
// at startup — the owner can finish setup, wipe and start over, or pick
// another business while the AI app keeps this same process running.
export type ResolveToolContext = () => Promise<ToolContext>

// Why no business can be resolved right now, in words for the AI to pass
// on; null for anything unexpected.
function connectionProblem(error: unknown): string | null {
  if (error instanceof LocalAiSetupError || error instanceof McpSessionError || error instanceof DatabaseBehindError) return error.message
  const code = (error as { code?: string } | null)?.code
  if (code === 'ECONNREFUSED' || code === '57P01' || code === '57P03') {
    return (
      'Void 没有在运行，连不上它的数据库。请让用户启动 Void，然后再试一次。\n' +
      'Void is not running: its database cannot be reached. Ask the user to start Void, then try again.'
    )
  }
  return null
}

export function createMcpServer(resolveContext: ResolveToolContext): Server {
  const server = new Server(
    { name: 'void', version: '0.1.0' },
    { capabilities: { tools: { listChanged: true }, resources: {} } },
  )

  // The business the previous call acted on. A different one now means the
  // ids and names the AI remembers belong to something else, so the next
  // result says so.
  let lastBusiness: { id: string; name: string } | null = null
  async function noteBusinessChange(ctx: ToolContext): Promise<string | null> {
    if (lastBusiness?.id === ctx.tenantId) return null
    const [row] = await ctx.db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, ctx.tenantId)).limit(1)
    const previous = lastBusiness
    lastBusiness = { id: ctx.tenantId, name: row?.name ?? ctx.tenantId }
    if (!previous) return null
    await server.sendToolListChanged().catch(() => undefined)
    return `Note: Void is now connected to the business "${lastBusiness.name}". Earlier calls acted on "${previous.name}" — ids from before do not apply here.`
  }

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    let generated: Awaited<ReturnType<typeof generateToolDefinitions>> = []
    try {
      generated = await generateToolDefinitions((await resolveContext()).catalog)
    } catch (error) {
      // Not set up yet: the fixed tools are still listed, and calling one
      // explains what to do. stdio.ts announces the full list once ready.
      if (!connectionProblem(error)) throw error
    }
    const tools = [...generated, ...FIXED_TOOL_DEFINITIONS]
    return {
      tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
    }
  })

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params
    let ctx: ToolContext
    let note: string | null
    try {
      ctx = await resolveContext()
      note = await noteBusinessChange(ctx)
    } catch (error) {
      const problem = connectionProblem(error)
      if (problem) return { content: [{ type: 'text', text: problem }], isError: true }
      throw error
    }
    const notes = note ? [{ type: 'text' as const, text: note }] : []
    try {
      const result = await executeTool(ctx, name, (args ?? {}) as Record<string, unknown>)
      // Item 3.21: "reading an uploaded image returns an MCP image the AI
      // can look at ... PDFs and spreadsheets come back in a form an AI
      // can read" — every other tool keeps returning its result as plain
      // JSON text, unchanged.
      if (isRawFileReadResult(name, result)) {
        const fileContent = await buildRawFileContent(result)
        if (fileContent) return { content: [...fileContent, ...notes] }
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }, ...notes] }
    } catch (error) {
      // Item 3.17: "errors say what was wrong and what would be accepted,
      // so the AI can fix its own call" — ToolError's message already
      // says that (Zod/catalog validation errors), so it's returned as
      // the tool's own error content rather than failing the whole MCP
      // call, same as the HTTP path returning 400 rather than 500.
      if (error instanceof ToolError) return { content: [{ type: 'text', text: error.message }, ...notes], isError: true }
      throw error
    }
  })

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: GUIDE_URI, name: 'How to use Void / Void 使用指南', mimeType: 'text/markdown' }],
  }))

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== GUIDE_URI) throw new ToolError(`no such resource "${request.params.uri}"`)
    let text: string
    try {
      text = await generateConnectionGuide((await resolveContext()).catalog)
    } catch (error) {
      const problem = connectionProblem(error)
      if (!problem) throw error
      text = problem
    }
    return { contents: [{ uri: GUIDE_URI, mimeType: 'text/markdown', text }] }
  })

  return server
}
