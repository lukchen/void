import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createApiToken } from '../src/auth/token-service.js'
import { initialiseBusiness } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { app } from '../src/index.js'
import { createMcpServer } from '../src/mcp/server.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function connectedClient(tenantId: string, actorId: string) {
  const catalog = new Catalog(db, tenantId)
  const server = createMcpServer(async () => ({ db, pool, tenantId, catalog, actorId }))
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test-client', version: '0.0.1' })
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
  return client
}

async function setUpOwner() {
  const email = `owner-${randomUUID()}@test.local`
  const password = 'correct horse battery staple'
  const result = await initialiseBusiness(db, {
    businessName: 'Files To AI Test Co',
    timezone: 'America/New_York',
    storeName: 'Main',
    ownerEmail: email,
    ownerPassword: password,
  })
  const token = await createApiToken(db, result.businessId, result.ownerId, 'test token')
  return { ...result, email, password, tokenId: token.id }
}

async function createRawFile(client: Client, mimeType: string, content: Buffer, originalName: string) {
  const result = await client.callTool({
    name: 'create_raw_file',
    arguments: { kind: 'import', original_name: originalName, mime_type: mimeType, content: content.toString('base64') },
  })
  expect(result.isError).toBeFalsy()
  return (JSON.parse((result.content as any[])[0].text) as { rowId: string }).rowId
}

// A minimal, hand-built PDF — no library needed to produce it, just to
// read it back. "Hello Void" is the one line of real text in it. The
// xref table's byte offsets are computed for real (not left as zeros):
// pdf.js's lenient "recover a broken xref" path turned out to behave
// inconsistently across how it gets invoked (observed directly: the
// same bytes parsed fine run standalone but failed with "bad XRef
// entry" inside a vitest worker) — a real scan/photo/export never has a
// broken xref table to begin with, so a valid one here is the fixture
// that actually matches what this code path sees in practice.
function buildMinimalPdf(): Buffer {
  const parts: string[] = []
  let offset = 0
  const objectOffsets: number[] = []
  const push = (chunk: string) => {
    parts.push(chunk)
    offset += Buffer.byteLength(chunk, 'latin1')
  }
  const pad = (n: number) => String(n).padStart(10, '0')

  push('%PDF-1.1\n')
  objectOffsets[1] = offset
  push('1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n')
  objectOffsets[2] = offset
  push('2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n')
  objectOffsets[3] = offset
  push('3 0 obj<</Type/Page/Parent 2 0 R/Resources<</Font<</F1 4 0 R>>>>/MediaBox[0 0 200 200]/Contents 5 0 R>>endobj\n')
  objectOffsets[4] = offset
  push('4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n')
  const stream = 'BT /F1 24 Tf 10 100 Td (Hello Void) Tj ET\n'
  objectOffsets[5] = offset
  push(`5 0 obj<</Length ${Buffer.byteLength(stream, 'latin1')}>>stream\n${stream}endstream endobj\n`)
  const xrefOffset = offset
  push('xref\n0 6\n')
  push('0000000000 65535 f \n')
  for (let i = 1; i <= 5; i++) push(`${pad(objectOffsets[i]!)} 00000 n \n`)
  push(`trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xrefOffset}\n%%EOF`)

  return Buffer.from(parts.join(''), 'latin1')
}

const MINIMAL_PDF = buildMinimalPdf()

describe('item 3.21 — files handed to the AI over MCP', () => {
  test('list_files_to_import is discoverable over MCP, not just HTTP (the bug this item fixes)', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)

    const { tools } = await client.listTools()
    expect(tools.some((t) => t.name === 'list_files_to_import')).toBe(true)
  })

  test('reading a small image returns it as an MCP image, unresized', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)
    const photo = await sharp({ create: { width: 100, height: 80, channels: 3, background: { r: 10, g: 20, b: 30 } } })
      .jpeg()
      .toBuffer()
    const id = await createRawFile(client, 'image/jpeg', photo, 'invoice.jpg')

    const read = await client.callTool({ name: 'read_raw_file', arguments: { id } })
    expect(read.isError).toBeFalsy()
    const content = read.content as any[]
    expect(content).toHaveLength(1)
    expect(content[0].type).toBe('image')
    expect(content[0].mimeType).toBe('image/jpeg')
    const decoded = Buffer.from(content[0].data, 'base64')
    const metadata = await sharp(decoded).metadata()
    expect(metadata.width).toBe(100)
    expect(metadata.height).toBe(80)
  })

  test('reading a large image ("over 3 MB" scale) scales it down to a long edge Claude\'s vision pipeline would use anyway', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)
    const photo = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 200, g: 100, b: 50 } } })
      .jpeg({ quality: 100 })
      .toBuffer()
    const id = await createRawFile(client, 'image/jpeg', photo, 'big-invoice-photo.jpg')

    const read = await client.callTool({ name: 'read_raw_file', arguments: { id } })
    const content = read.content as any[]
    expect(content[0].type).toBe('image')
    const decoded = Buffer.from(content[0].data, 'base64')
    expect(decoded.length).toBeLessThan(photo.length)
    const metadata = await sharp(decoded).metadata()
    expect(Math.max(metadata.width ?? 0, metadata.height ?? 0)).toBeLessThanOrEqual(1568)
  })

  test('reading a PDF returns its extracted text, not base64 bytes the AI cannot read', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)
    const id = await createRawFile(client, 'application/pdf', MINIMAL_PDF, 'invoice.pdf')

    const read = await client.callTool({ name: 'read_raw_file', arguments: { id } })
    const content = read.content as any[]
    expect(content[0].type).toBe('text')
    expect(content[0].text).toContain('Hello Void')
  })

  test('reading a spreadsheet (xlsx) returns its rows as readable text', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)
    const XLSX = await import('xlsx')
    const workbook = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([
      ['ingredient', 'price'],
      ['pork belly', '2.95'],
    ])
    XLSX.utils.book_append_sheet(workbook, sheet, 'Sheet1')
    const xlsxBytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    const id = await createRawFile(
      client,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      xlsxBytes,
      'quotes.xlsx',
    )

    const read = await client.callTool({ name: 'read_raw_file', arguments: { id } })
    const content = read.content as any[]
    expect(content[0].type).toBe('text')
    expect(content[0].text).toContain('pork belly')
    expect(content[0].text).toContain('2.95')
  })

  test('reading a CSV returns its text directly', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)
    const id = await createRawFile(client, 'text/csv', Buffer.from('ingredient,price\ndaikon,0.01\n'), 'quotes.csv')

    const read = await client.callTool({ name: 'read_raw_file', arguments: { id } })
    const content = read.content as any[]
    expect(content[0].type).toBe('text')
    expect(content[0].text).toContain('daikon')
  })

  test('other tool results are unaffected — still plain JSON text', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)

    const result = await client.callTool({ name: 'create_supplier', arguments: { name: 'Unaffected Supplier' } })
    const content = result.content as any[]
    expect(content[0].type).toBe('text')
    expect(() => JSON.parse(content[0].text)).not.toThrow()
  })

  test('search_raw_file (list) never includes file content, only details', async () => {
    const owner = await setUpOwner()
    const client = await connectedClient(owner.businessId, `token:${owner.tokenId}`)
    await createRawFile(client, 'text/csv', Buffer.from('a,b\n1,2\n'), 'listed.csv')

    const search = await client.callTool({ name: 'search_raw_file', arguments: {} })
    const rows = JSON.parse((search.content as any[])[0].text).rows as Array<Record<string, unknown>>
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.content).toBeUndefined()
  })
})

describe('item 3.21 — files handed to the AI over HTTP', () => {
  async function loginAndGetCookie(email: string, password: string): Promise<string> {
    const response = await app.request('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    const setCookie = response.headers.get('set-cookie')
    const match = setCookie ? /void_session=([^;]+)/.exec(setCookie) : null
    if (!match) throw new Error('no session cookie')
    return `void_session=${match[1]}`
  }

  test('GET /tools lists list_files_to_import (the HTTP half of the same shared list)', async () => {
    const owner = await setUpOwner()
    const cookie = await loginAndGetCookie(owner.email, owner.password)

    const response = await app.request('/tools', { headers: { cookie, 'x-tenant-id': owner.businessId } })
    const body = (await response.json()) as { tools: Array<{ name: string }> }
    expect(body.tools.some((t) => t.name === 'list_files_to_import')).toBe(true)
  })

  test('GET /entities/raw_file (the human-facing list) never includes file content either', async () => {
    const owner = await setUpOwner()
    const cookie = await loginAndGetCookie(owner.email, owner.password)
    const createResponse = await app.request('/tools/create_raw_file', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': owner.businessId, 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'import',
        original_name: 'http-listed.csv',
        mime_type: 'text/csv',
        content: Buffer.from('x,y\n1,2\n').toString('base64'),
      }),
    })
    expect(createResponse.status).toBe(200)

    const listResponse = await app.request('/entities/raw_file', { headers: { cookie, 'x-tenant-id': owner.businessId } })
    const body = (await listResponse.json()) as { result: Array<Record<string, unknown>> }
    expect(body.result.length).toBeGreaterThan(0)
    for (const row of body.result) expect(row.content).toBeUndefined()
  })
})
