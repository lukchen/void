import type { ImageContent, TextContent } from '@modelcontextprotocol/sdk/types.js'
import sharp from 'sharp'
import * as XLSX from 'xlsx'

type McpContent = TextContent | ImageContent

const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
const SPREADSHEET_MIME_TYPES = new Set([
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])

// Claude's own vision pipeline already downsamples any image past this
// long edge before it ever reaches the model (anything bigger is wasted
// bytes, not wasted detail) — matching it here means "scaled down if
// needed" never throws away information the AI could actually have used.
const MAX_INLINE_IMAGE_EDGE = 1568
const RESIZED_JPEG_QUALITY = 82

// Item 3.21: "reading an uploaded image returns an MCP image the AI can
// look at, scaled down if needed, not a base64 string. PDFs and
// spreadsheets come back in a form an AI can read." `read_raw_file`
// (the generic `read_<entity>` tool, tools/execute.ts) already returns
// the right bytes — this is purely about how the MCP transport wraps
// them (src/mcp/server.ts), never about the HTTP surface, which has no
// equivalent of an MCP image block and keeps returning base64 JSON.
//
// Never throws: a file whose bytes don't actually match its declared
// mime type (a mislabeled upload, a corrupt PDF) falls back to the
// plain JSON the caller would have gotten before this item, rather than
// failing the whole tool call over a best-effort preview.
export async function buildRawFileContent(row: { mimeType: unknown; content: unknown }): Promise<McpContent[] | null> {
  const mimeType = typeof row.mimeType === 'string' ? row.mimeType : null
  const base64 = typeof row.content === 'string' ? row.content : null
  if (!mimeType || !base64) return null

  try {
    if (IMAGE_MIME_TYPES.has(mimeType)) {
      const { data, mimeType: outMimeType } = await scaleImageIfNeeded(Buffer.from(base64, 'base64'), mimeType)
      return [{ type: 'image', data: data.toString('base64'), mimeType: outMimeType }]
    }
    if (mimeType === 'application/pdf') {
      return [{ type: 'text', text: await extractPdfText(Buffer.from(base64, 'base64')) }]
    }
    if (SPREADSHEET_MIME_TYPES.has(mimeType)) {
      return [{ type: 'text', text: extractSpreadsheetText(Buffer.from(base64, 'base64')) }]
    }
  } catch {
    return null
  }
  return null
}

async function extractPdfText(data: Buffer): Promise<string> {
  // pdfjs-dist, not the abandoned `pdf-parse` package: that package's
  // own `index.js` has a top-level "debug self-test" (reads a bundled
  // fixture PDF off disk) that runs whenever `module.parent` is falsy —
  // true for a dynamic `import()` from ESM — crashing with a spurious
  // ENOENT every time; its bundled pdf.js is also a 2016-era version
  // that rejected some real PDFs a current one parses fine. pdfjs-dist
  // is the actively maintained library it wraps anyway.
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(data) }).promise
  const pages: string[] = []
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber)
    const content = await page.getTextContent()
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
  }
  return pages.join('\n\n')
}

async function scaleImageIfNeeded(data: Buffer, mimeType: string): Promise<{ data: Buffer; mimeType: string }> {
  const metadata = await sharp(data).metadata()
  const longEdge = Math.max(metadata.width ?? 0, metadata.height ?? 0)
  if (longEdge <= MAX_INLINE_IMAGE_EDGE) return { data, mimeType }

  const resized = await sharp(data)
    .resize({ width: MAX_INLINE_IMAGE_EDGE, height: MAX_INLINE_IMAGE_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: RESIZED_JPEG_QUALITY })
    .toBuffer()
  return { data: resized, mimeType: 'image/jpeg' }
}

function extractSpreadsheetText(data: Buffer): string {
  const workbook = XLSX.read(data, { type: 'buffer' })
  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name]
    const csv = sheet ? XLSX.utils.sheet_to_csv(sheet) : ''
    return workbook.SheetNames.length > 1 ? `# ${name}\n${csv}` : csv
  }).join('\n\n')
}
