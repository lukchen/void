import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { pool } from '../src/db/client.js'
import { app } from '../src/index.js'
import { getStartup, setStartup, type StartupPaths } from '../src/setup/startup.js'

afterAll(async () => {
  await pool.end()
})

const headers = { host: 'localhost:3000', 'content-type': 'application/json' }

describe('item 3.46 — starting and stopping Void', () => {
  test('another website cannot stop Void or change how it starts', async () => {
    for (const path of ['/settings/stop', '/settings/startup']) {
      const response = await app.request(path, { method: 'POST', headers: { ...headers, origin: 'https://example.com' }, body: '{}' })
      expect(response.status).toBe(403)
    }
  })

  test('without a business there is nobody to act for', async () => {
    expect((await app.request('/settings/stop', { method: 'POST', headers })).status).toBeGreaterThanOrEqual(400)
    expect((await app.request('/settings/startup', { headers })).status).toBeGreaterThanOrEqual(400)
  })

  test('the launcher can tell which Void answers', async () => {
    const info = await (await app.request('/local/instance', { headers })).json()
    expect(info).toMatchObject({ app: 'void', pid: process.pid, managed: false })
  })

  // Real shortcut files, in a temporary folder (with a non-ASCII name, as on
  // a Chinese Windows) — never this computer's own desktop.
  test.runIf(process.platform === 'win32')('creates and removes only the shortcuts that were asked for', { timeout: 60_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'void-startup-'))
    const paths: StartupPaths = { desktopDir: join(root, '桌面'), startupDir: join(root, 'Startup'), answeredFile: join(root, 'state', 'answered') }
    await mkdir(paths.desktopDir)
    await mkdir(paths.startupDir)
    try {
      expect(await getStartup(paths)).toEqual({ desktopShortcut: false, startWithWindows: false, answered: false })
      await setStartup(paths, { desktopShortcut: true, startWithWindows: true })
      expect(await getStartup(paths)).toEqual({ desktopShortcut: true, startWithWindows: true, answered: true })
      await setStartup(paths, { desktopShortcut: true, startWithWindows: false })
      expect(await getStartup(paths)).toEqual({ desktopShortcut: true, startWithWindows: false, answered: true })
      // A shortcut file stores its target and icon as UTF-16 text.
      const link = (await readFile(join(paths.desktopDir, 'Void Restaurant.lnk'))).toString('utf16le')
      expect(link + (await readFile(join(paths.desktopDir, 'Void Restaurant.lnk'))).subarray(1).toString('utf16le')).toContain('void.ico')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
