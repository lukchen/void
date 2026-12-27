import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { initialiseBusiness } from '../src/business/service.js'
import { db, pool } from '../src/db/client.js'
import { importRunRows } from '../src/db/import-schema.js'
import { app } from '../src/index.js'

beforeAll(async () => {
  await migrate(db, { migrationsFolder: './drizzle' })
})

afterAll(async () => {
  await pool.end()
})

async function setUpOwner() {
  const email = `owner-${randomUUID()}@test.local`
  const password = 'correct horse battery staple'
  const result = await initialiseBusiness(db, {
    businessName: 'Test Co',
    timezone: 'America/New_York',
    storeName: 'Main',
    ownerEmail: email,
    ownerPassword: password,
  })
  return { ...result, email, password }
}

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get('set-cookie')
  if (!setCookie) throw new Error('no set-cookie header')
  const match = /void_session=([^;]+)/.exec(setCookie)
  if (!match) throw new Error('no void_session cookie in set-cookie header')
  return `void_session=${match[1]}`
}

async function login(email: string, password: string): Promise<string> {
  const response = await app.request('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  expect(response.status).toBe(200)
  return sessionCookieFrom(response)
}

async function setUpAuthedTenant() {
  const owner = await setUpOwner()
  const cookie = await login(owner.email, owner.password)
  return { tenantId: owner.businessId, cookie }
}

describe('item 3.16 — Import HTTP endpoints', () => {
  test('GET /import/files lists an uploaded file as "waiting"', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const content = Buffer.from('invoice bytes').toString('base64')

    const upload = await app.request('/import/upload', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'photo', original_name: 'a.jpg', mime_type: 'image/jpeg', content }),
    })
    expect(upload.status).toBe(200)
    const { result } = (await upload.json()) as { result: { rowId: string } }

    const list = await app.request('/import/files', { headers: { cookie, 'x-tenant-id': tenantId } })
    expect(list.status).toBe(200)
    const { result: files } = (await list.json()) as { result: Array<{ id: string; status: string }> }
    expect(files.find((f) => f.id === result.rowId)?.status).toBe('waiting')
  })

  test('GET /import/files/:id/content serves the original bytes back', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const content = Buffer.from('invoice bytes').toString('base64')
    const upload = await app.request('/import/upload', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'photo', original_name: 'a.jpg', mime_type: 'image/jpeg', content }),
    })
    const { result } = (await upload.json()) as { result: { rowId: string } }

    const fileResponse = await app.request(`/import/files/${result.rowId}/content`, {
      headers: { cookie, 'x-tenant-id': tenantId },
    })
    expect(fileResponse.status).toBe(200)
    expect(fileResponse.headers.get('content-type')).toBe('image/jpeg')
    const bytes = Buffer.from(await fileResponse.arrayBuffer())
    expect(bytes.toString()).toBe('invoice bytes')
  })

  test('uploading the same bytes twice is flagged as a duplicate unless forced', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const bytes = Buffer.from('same invoice bytes')
    const content = bytes.toString('base64')

    const first = await app.request('/import/upload', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'photo', original_name: 'a.jpg', mime_type: 'image/jpeg', content }),
    })
    expect(first.status).toBe(200)

    const second = await app.request('/import/upload', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'photo', original_name: 'b.jpg', mime_type: 'image/jpeg', content }),
    })
    expect(second.status).toBe(409)
    const duplicateBody = (await second.json()) as { duplicate: { originalName: string } }
    expect(duplicateBody.duplicate.originalName).toBe('a.jpg')

    const forced = await app.request('/import/upload', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'photo', original_name: 'b.jpg', mime_type: 'image/jpeg', content, force: true }),
    })
    expect(forced.status).toBe(200)
  })

  test('rejects an unsupported file type before it ever reaches create_raw_file', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const response = await app.request('/import/upload', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'file',
        original_name: 'a.exe',
        mime_type: 'application/x-msdownload',
        content: Buffer.from('x').toString('base64'),
      }),
    })
    expect(response.status).toBe(400)
  })

  test('retry-row resubmits a failed row\'s original data and it becomes entered', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const content = Buffer.from('bad row invoice').toString('base64')
    const upload = await app.request('/import/upload', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'photo', original_name: 'a.jpg', mime_type: 'image/jpeg', content }),
    })
    const { result: rawFile } = (await upload.json()) as { result: { rowId: string } }

    // A row missing required fields fails the first time...
    await app.request('/tools/batch_create', {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({ entity_type_key: 'ingredient', raw_file_id: rawFile.rowId, rows: [{ name_zh: '食材' }] }),
    })

    const detailBefore = await app.request(`/import/files/${rawFile.rowId}`, { headers: { cookie, 'x-tenant-id': tenantId } })
    const { result: before } = (await detailBefore.json()) as {
      result: { rows: Array<{ id: string; outcome: string; rowData: Record<string, unknown> }> }
    }
    expect(before.rows[0]?.outcome).toBe('failed')

    // ...retrying with the field filled in (simulating a human fixing the
    // stored rowData) should succeed via the exact same batch_create path.
    const fixedRowData = { ...before.rows[0]!.rowData, name_en: 'fixed ingredient', base_unit: 'g' }
    await db.update(importRunRows).set({ rowData: fixedRowData }).where(eq(importRunRows.id, before.rows[0]!.id))

    const retry = await app.request(`/import/files/${rawFile.rowId}/retry-row`, {
      method: 'POST',
      headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
      body: JSON.stringify({ import_run_row_id: before.rows[0]!.id }),
    })
    expect(retry.status).toBe(200)

    const detailAfter = await app.request(`/import/files/${rawFile.rowId}`, { headers: { cookie, 'x-tenant-id': tenantId } })
    const { result: after } = (await detailAfter.json()) as { result: { rows: Array<{ outcome: string }> } }
    expect(after.rows.some((r) => r.outcome === 'entered')).toBe(true)
  })

  test('item 3.40 — retrying a failed update changes the row instead of creating one', async () => {
    const { tenantId, cookie } = await setUpAuthedTenant()
    const post = async (path: string, body: unknown) => {
      const response = await app.request(path, {
        method: 'POST',
        headers: { cookie, 'x-tenant-id': tenantId, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      expect(response.status).toBe(200)
      return ((await response.json()) as { result: any }).result
    }
    const source_link = { title: 'sheet', url: 'https://example.com/s' }
    await post('/tools/batch_update', { entity_type_key: 'ingredient', source_link, rows: [{ id: '盐', name_en: 'salt' }] })
    await post('/tools/create_ingredient', { name_zh: '盐', base_unit: 'g' })

    const { result: files } = (await (await app.request('/import/files', { headers: { cookie, 'x-tenant-id': tenantId } })).json()) as { result: Array<{ id: string }> }
    const fileId = files[0]!.id
    const { result: detail } = (await (await app.request(`/import/files/${fileId}`, { headers: { cookie, 'x-tenant-id': tenantId } })).json()) as { result: { rows: Array<{ id: string; operation: string; outcome: string }> } }
    expect(detail.rows).toMatchObject([{ operation: 'update', outcome: 'failed' }])

    expect(await post(`/import/files/${fileId}/retry-row`, { import_run_row_id: detail.rows[0]!.id })).toMatchObject({ changed: 1 })
    expect((await post('/tools/search_ingredient', {})).rows).toMatchObject([{ nameZh: '盐', nameEn: 'salt' }])
  })
})
