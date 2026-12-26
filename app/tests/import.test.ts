import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { registerCoreEntityTypes } from '../src/catalog/core-entities.js'
import { registerProvenanceEntityTypes } from '../src/catalog/provenance-entities.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords } from '../src/db/schema.js'
import { Writer } from '../src/writer/service.js'
import {
  findDuplicateRawFile,
  getImportFileDetail,
  getImportFiles,
  validateUpload,
  UploadValidationError,
} from '../src/import/service.js'
import { executeTool, type ToolContext } from '../src/tools/execute.js'
import { executeListFilesToImport } from '../src/tools/imports.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpTenant() {
  const tenantId = randomUUID()
  const catalog = new Catalog(db, tenantId)
  await registerCoreEntityTypes(catalog)
  await registerProvenanceEntityTypes(catalog)
  const ctx: ToolContext = { db, pool, tenantId, catalog }
  return { tenantId, ctx }
}

async function createRawFile(ctx: ToolContext) {
  return (await executeTool(ctx, 'create_raw_file', {
    kind: 'invoice_photo',
    original_name: 'invoice.jpg',
    mime_type: 'image/jpeg',
    content: Buffer.from('fake bytes').toString('base64'),
    received_at: new Date().toISOString(),
  })) as any
}

describe('item 3.16: import status derivation', () => {
  test('a raw_file with no batch_create call against it is "waiting"', async () => {
    const { ctx, tenantId } = await setUpTenant()
    const rawFile = await createRawFile(ctx)

    const files = await getImportFiles(db, tenantId)
    const summary = files.find((f) => f.id === rawFile.rowId)
    expect(summary?.status).toBe('waiting')
    expect(summary?.totalRows).toBe(0)
  })

  test('all rows approved makes the file "done"', async () => {
    const { ctx, tenantId } = await setUpTenant()
    const rawFile = await createRawFile(ctx)

    await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      raw_file_id: rawFile.rowId,
      rows: [
        { name_zh: '食材1', name_en: 'ingredient 1', base_unit: 'g' },
        { name_zh: '食材2', name_en: 'ingredient 2', base_unit: 'g' },
      ],
    })

    const files = await getImportFiles(db, tenantId)
    const summary = files.find((f) => f.id === rawFile.rowId)
    expect(summary?.status).toBe('done')
    expect(summary?.totalRows).toBe(2)
    expect(summary?.failedCount).toBe(0)
    expect(summary?.pendingCount).toBe(0)
  })

  test('a row that failed validation makes the file "has_errors"', async () => {
    const { ctx, tenantId } = await setUpTenant()
    const rawFile = await createRawFile(ctx)

    await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      raw_file_id: rawFile.rowId,
      rows: [
        { name_zh: '好食材', name_en: 'good ingredient', base_unit: 'g' },
        { name_zh: '坏食材', not_a_real_field: 'nope' },
      ],
    })

    const files = await getImportFiles(db, tenantId)
    const summary = files.find((f) => f.id === rawFile.rowId)
    expect(summary?.status).toBe('has_errors')
    expect(summary?.failedCount).toBe(1)
  })

  test('a low-confidence row makes the file "partly_entered", then "done" once approved', async () => {
    const { ctx, tenantId } = await setUpTenant()
    const rawFile = await createRawFile(ctx)

    await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      raw_file_id: rawFile.rowId,
      rows: [{ name_zh: '不确定', name_en: 'uncertain', base_unit: 'g', __low_confidence__: true }],
    })

    const beforeApproval = await getImportFiles(db, tenantId)
    expect(beforeApproval.find((f) => f.id === rawFile.rowId)?.status).toBe('partly_entered')

    const [pendingRecord] = await db
      .select()
      .from(changeRecords)
      .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending')))
    expect(pendingRecord).toBeTruthy()
    await new Writer(db, tenantId, ctx.catalog).approve(pendingRecord!.id, 'tester')

    const afterApproval = await getImportFiles(db, tenantId)
    expect(afterApproval.find((f) => f.id === rawFile.rowId)?.status).toBe('done')
  })

  test('a pending row later rejected counts as an error, not forever pending', async () => {
    const { ctx, tenantId } = await setUpTenant()
    const rawFile = await createRawFile(ctx)

    await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      raw_file_id: rawFile.rowId,
      rows: [{ name_zh: '不确定', name_en: 'uncertain', base_unit: 'g', __low_confidence__: true }],
    })
    const [pendingRecord] = await db
      .select()
      .from(changeRecords)
      .where(and(eq(changeRecords.tenantId, tenantId), eq(changeRecords.status, 'pending')))
    await new Writer(db, tenantId, ctx.catalog).reject(pendingRecord!.id, 'tester')

    const files = await getImportFiles(db, tenantId)
    expect(files.find((f) => f.id === rawFile.rowId)?.status).toBe('has_errors')
  })

  test('getImportFileDetail resolves an entered row to its current record', async () => {
    const { ctx, tenantId } = await setUpTenant()
    const rawFile = await createRawFile(ctx)

    await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      raw_file_id: rawFile.rowId,
      rows: [{ name_zh: '食材', name_en: 'ingredient', base_unit: 'g' }],
    })

    const detail = await getImportFileDetail(db, tenantId, rawFile.rowId)
    expect(detail?.rows).toHaveLength(1)
    expect(detail?.rows[0]?.outcome).toBe('entered')
    expect((detail?.rows[0]?.createdRow as any)?.nameEn).toBe('ingredient')
  })

  test('list_files_to_import excludes files that are already fully done', async () => {
    const { ctx, tenantId } = await setUpTenant()
    const doneFile = await createRawFile(ctx)
    await executeTool(ctx, 'batch_create', {
      entity_type_key: 'ingredient',
      raw_file_id: doneFile.rowId,
      rows: [{ name_zh: '食材', name_en: 'ingredient', base_unit: 'g' }],
    })
    const waitingFile = await createRawFile(ctx)

    const results = (await executeListFilesToImport(ctx)) as any[]
    const ids = results.map((r) => r.id)
    expect(ids).toContain(waitingFile.rowId)
    expect(ids).not.toContain(doneFile.rowId)
  })

  test('findDuplicateRawFile matches on content_hash within the same tenant', async () => {
    const { ctx, tenantId } = await setUpTenant()
    const rawFile = await executeTool(ctx, 'create_raw_file', {
      kind: 'invoice_photo',
      original_name: 'invoice.jpg',
      mime_type: 'image/jpeg',
      content: Buffer.from('fake bytes').toString('base64'),
      content_hash: 'abc123',
      received_at: new Date().toISOString(),
    })

    const found = await findDuplicateRawFile(db, tenantId, 'abc123')
    expect(found?.id).toBe((rawFile as any).rowId)
    expect(await findDuplicateRawFile(db, tenantId, 'no-such-hash')).toBeNull()
  })
})

describe('item 3.16: upload validation', () => {
  test('rejects an unsupported mime type', () => {
    expect(() => validateUpload('application/x-msdownload', 100)).toThrow(UploadValidationError)
  })

  test('rejects a file over the size limit', () => {
    expect(() => validateUpload('image/jpeg', 21 * 1024 * 1024)).toThrow(UploadValidationError)
  })

  test('accepts an allowed type under the size limit', () => {
    expect(() => validateUpload('application/pdf', 1024)).not.toThrow()
  })
})
