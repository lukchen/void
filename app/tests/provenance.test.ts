import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Catalog } from '../src/catalog/service.js'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerProvenanceEntityTypes } from '../src/catalog/provenance-entities.js'
import { db, pool } from '../src/db/client.js'
import { ingredients, provenance as provenanceTable, quotes, rawFiles, suppliers } from '../src/db/schema.js'
import { Provenance } from '../src/provenance/service.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

describe('raw files and provenance', () => {
  test('the $3.46/lb on 牛腩 resolves, through one API call, to the stored invoice and its line', async () => {
    const tenantId = randomUUID()
    const provenance = new Provenance(db, tenantId)

    const settlementSheet = Buffer.from('Fantuan settlement, 2026-12-01..2026-12-07\n牛腩,3.46,lb\n')
    const rawFile = await provenance.storeRawFile({
      kind: 'platform_report',
      originalName: 'fantuan-settlement-2026-12-07.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: settlementSheet,
    })

    const provenanceRow = await provenance.recordFromRawFile({
      rawFileId: rawFile.id,
      locator: 'row 2',
    })

    const [beefBrisket] = await db
      .insert(ingredients)
      .values({ tenantId, nameZh: '牛腩', nameEn: 'beef brisket', baseUnit: 'lb' })
      .returning()
    if (!beefBrisket) throw new Error('insert failed')
    const [supplier] = await db.insert(suppliers).values({ tenantId, name: 'US Foods' }).returning()
    if (!supplier) throw new Error('insert failed')

    const [quote] = await db
      .insert(quotes)
      .values({
        tenantId,
        ingredientId: beefBrisket.id,
        supplierId: supplier.id,
        pricePerUnit: '3.46',
        unit: 'lb',
        preferred: true,
        quotedAt: new Date(),
        provenanceId: provenanceRow.id,
      })
      .returning()
    if (!quote) throw new Error('insert failed')

    const [storedQuote] = await db.select().from(quotes).where(eq(quotes.id, quote.id))
    expect(storedQuote?.provenanceId).toBe(provenanceRow.id)

    const resolved = await provenance.resolve(storedQuote!.provenanceId!)
    expect(resolved.source).toBe('raw_file')
    expect(resolved.locator).toBe('row 2')
    expect(resolved.rawFile?.originalName).toBe('fantuan-settlement-2026-12-07.xlsx')
    expect(resolved.rawFile?.content!.toString()).toBe(settlementSheet.toString())
  })

  test('a manually entered value carries who entered it and when', async () => {
    const tenantId = randomUUID()
    const provenance = new Provenance(db, tenantId)

    const provenanceRow = await provenance.recordManual({
      enteredBy: '庄太太',
      note: '盘点时口头报的量',
    })

    const resolved = await provenance.resolve(provenanceRow.id)
    expect(resolved.source).toBe('manual')
    expect(resolved.enteredBy).toBe('庄太太')
    expect(resolved.rawFile).toBeUndefined()
  })

  test('superseding a raw file leaves the original row untouched', async () => {
    const tenantId = randomUUID()
    const provenance = new Provenance(db, tenantId)

    const original = await provenance.storeRawFile({
      kind: 'invoice_photo',
      originalName: 'invoice-2026-11-01.jpg',
      mimeType: 'image/jpeg',
      content: Buffer.from('original photo bytes'),
    })

    const correction = await provenance.storeRawFile({
      kind: 'invoice_photo',
      originalName: 'invoice-2026-11-01-rescan.jpg',
      mimeType: 'image/jpeg',
      content: Buffer.from('corrected photo bytes'),
      supersedesId: original.id,
    })

    expect(correction.supersedesId).toBe(original.id)

    const [stillThere] = await db.select().from(rawFiles).where(eq(rawFiles.id, original.id))
    expect(stillThere?.content!.toString()).toBe('original photo bytes')
    expect(stillThere?.originalName).toBe('invoice-2026-11-01.jpg')
  })

  test('provenance rejects a raw_file source with no raw file', async () => {
    const tenantId = randomUUID()
    await expect(
      db.insert(provenanceTable).values({
        tenantId,
        source: 'raw_file',
      }),
    ).rejects.toThrow()
  })

  test('provenance rejects a manual source with no entered-by', async () => {
    const tenantId = randomUUID()
    await expect(
      db.insert(provenanceTable).values({
        tenantId,
        source: 'manual',
      }),
    ).rejects.toThrow()
  })

  test('registers raw_file and provenance in the catalog, and wires quote.provenance as a ref', async () => {
    const catalog = new Catalog(db, randomUUID())
    await registerCoreEntityTypes(catalog)
    await registerProvenanceEntityTypes(catalog)

    const rawFile = await catalog.getEntityType('raw_file')
    expect(rawFile?.name).toEqual({ zh: '原始文件', en: 'raw file' })

    const quote = await catalog.getEntityType('quote')
    const provenanceField = quote?.fields.find((f) => f.key === 'provenance_id')
    expect(provenanceField?.type).toBe('ref')
    expect(provenanceField?.refEntityTypeKey).toBe('provenance')
  })

  // Item 3.1's own acceptance case: the generated tools, not the Provenance
  // service directly — this is the path an external AI (the user's own,
  // pre-Stage-7) actually calls.
  describe('wired into the Writer and the generated tools (item 3.1)', () => {
    async function setUpTenant() {
      const tenantId = randomUUID()
      const catalog = new Catalog(db, tenantId)
      await registerCoreEntityTypes(catalog)
      await registerProvenanceEntityTypes(catalog)
      const ctx: ToolContext = { db, pool, tenantId, catalog }
      return { tenantId, ctx }
    }

    test('create_raw_file → create_provenance → create_quote round-trips through the generated tools, bytes and all', async () => {
      const { ctx } = await setUpTenant()

      // Photo-sized: a few hundred KB of non-text bytes, not a short string
      // — this is the part that actually exercises base64 transport rather
      // than a toy-sized payload that would pass even with a broken coder.
      const photoBytes = Buffer.alloc(300_000)
      for (let i = 0; i < photoBytes.length; i++) photoBytes[i] = i % 256

      const rawFile = (await executeTool(ctx, 'create_raw_file', {
        kind: 'invoice_photo',
        original_name: 'invoice-2026-12-20.jpg',
        mime_type: 'image/jpeg',
        content: photoBytes.toString('base64'),
        received_at: new Date('2026-12-20T09:00:00Z').toISOString(),
        __full_result__: true,
      })) as any
      expect(rawFile.status).toBe('approved')
      // Item 3.16: create_raw_file's own response echoes `patch.content` —
      // `change_records.patch` is jsonb, which round-trips a Buffer through
      // `Buffer.prototype.toJSON()` rather than keeping a real Buffer
      // instance; without execute.ts's encodeBinaryFields this would come
      // back as `{type:'Buffer',data:[...]}`, not the base64 string an AI
      // caller actually sent and expects to see echoed back.
      expect(rawFile.patch.content).toBe(photoBytes.toString('base64'))

      const provenanceRecord = (await executeTool(ctx, 'create_provenance', {
        source: 'raw_file',
        raw_file_id: rawFile.rowId,
        locator: 'full page',
        entered_at: new Date('2026-12-20T09:05:00Z').toISOString(),
      })) as any
      expect(provenanceRecord.status).toBe('approved')

      const ingredient = (await executeTool(ctx, 'create_ingredient', {
        name_zh: '牛腩',
        name_en: 'beef brisket',
        base_unit: 'lb',
      })) as any
      const supplier = (await executeTool(ctx, 'create_supplier', { name: 'US Foods' })) as any

      const quote = (await executeTool(ctx, 'create_quote', {
        ingredient_id: ingredient.rowId,
        supplier_id: supplier.rowId,
        price_per_unit: '3.46',
        unit: 'lb',
        preferred: true,
        quoted_at: new Date('2026-12-20T09:10:00Z').toISOString(),
        provenance_id: provenanceRecord.rowId,
      })) as any
      expect(quote.status).toBe('approved')

      const [storedRawFile] = await db.select().from(rawFiles).where(eq(rawFiles.id, rawFile.rowId))
      expect(storedRawFile?.content!.equals(photoBytes)).toBe(true)

      const storedQuote = (await executeTool(ctx, 'read_quote', { id: quote.rowId })) as any
      expect(storedQuote.provenanceId).toBe(provenanceRecord.rowId)
    })

    test('raw_file and provenance rows can never be updated, even through the generated tools', async () => {
      const { ctx } = await setUpTenant()

      const rawFile = (await executeTool(ctx, 'create_raw_file', {
        kind: 'invoice_photo',
        original_name: 'invoice.jpg',
        mime_type: 'image/jpeg',
        content: Buffer.from('original bytes').toString('base64'),
        received_at: new Date().toISOString(),
      })) as any

      // Item 3.22: executeTool only ever throws ToolError (never a raw
      // WriterError) — this is now asserted in tests/tool-errors.test.ts;
      // here we just confirm the message survives the translation intact.
      await expect(executeTool(ctx, 'update_raw_file', { id: rawFile.rowId, kind: 'corrected' })).rejects.toThrow(
        /never mutated/,
      )

      const provenanceRecord = (await executeTool(ctx, 'create_provenance', {
        source: 'manual',
        entered_by: 'test',
        entered_at: new Date().toISOString(),
      })) as any

      await expect(
        executeTool(ctx, 'update_provenance', { id: provenanceRecord.rowId, locator: 'corrected' }),
      ).rejects.toThrow(/never mutated/)
    })
  })
})
