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
    expect(resolved.rawFile?.content.toString()).toBe(settlementSheet.toString())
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
    expect(stillThere?.content.toString()).toBe('original photo bytes')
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
})
