import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { executeTool, ToolError, type ToolContext } from '../tools/execute.js'
import { FIXED_TOOL_DEFINITIONS } from '../tools/fixed.js'
import { generateToolDefinitions } from '../tools/generate.js'
import { buildRawFileContent } from './file-content.js'
import { generateConnectionGuide } from './guide.js'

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
export function createMcpServer(ctx: ToolContext): Server {
  const server = new Server(
    { name: 'void', version: '0.1.0' },
    { capabilities: { tools: {}, resources: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const generated = await generateToolDefinitions(ctx.catalog)
    const tools = [...generated, ...FIXED_TOOL_DEFINITIONS]
    return {
      tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
    }
  })

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params
    try {
      const result = await executeTool(ctx, name, (args ?? {}) as Record<string, unknown>)
      // Item 3.21: "reading an uploaded image returns an MCP image the AI
      // can look at ... PDFs and spreadsheets come back in a form an AI
      // can read" — every other tool keeps returning its result as plain
      // JSON text, unchanged.
      if (isRawFileReadResult(name, result)) {
        const fileContent = await buildRawFileContent(result)
        if (fileContent) return { content: fileContent }
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }] }
    } catch (error) {
      // Item 3.17: "errors say what was wrong and what would be accepted,
      // so the AI can fix its own call" — ToolError's message already
      // says that (Zod/catalog validation errors), so it's returned as
      // the tool's own error content rather than failing the whole MCP
      // call, same as the HTTP path returning 400 rather than 500.
      if (error instanceof ToolError) return { content: [{ type: 'text', text: error.message }], isError: true }
      throw error
    }
  })

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{ uri: GUIDE_URI, name: 'How to use Void / Void 使用指南', mimeType: 'text/markdown' }],
  }))

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== GUIDE_URI) throw new ToolError(`no such resource "${request.params.uri}"`)
    const text = await generateConnectionGuide(ctx.catalog)
    return { contents: [{ uri: GUIDE_URI, mimeType: 'text/markdown', text }] }
  })

  return server
}
