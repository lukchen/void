import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import {
  ClaudeDesktopConfigError,
  buildVoidServerEntry,
  claudeDesktopConfigPath,
  connectClaudeDesktop,
  disconnectClaudeDesktop,
  parseExistingConfig,
  withVoidServerAdded,
  withVoidServerRemoved,
} from '../src/mcp/claude-desktop-config.js'

describe('item 3.19 — Claude Desktop config path', () => {
  test('win32 uses APPDATA', () => {
    const original = process.env.APPDATA
    process.env.APPDATA = 'C:\\Users\\someone\\AppData\\Roaming'
    try {
      expect(claudeDesktopConfigPath('win32')).toBe(join('C:\\Users\\someone\\AppData\\Roaming', 'Claude', 'claude_desktop_config.json'))
    } finally {
      if (original === undefined) delete process.env.APPDATA
      else process.env.APPDATA = original
    }
  })

  test('win32 with no APPDATA set has nowhere to look', () => {
    const original = process.env.APPDATA
    delete process.env.APPDATA
    try {
      expect(claudeDesktopConfigPath('win32')).toBeNull()
    } finally {
      if (original !== undefined) process.env.APPDATA = original
    }
  })

  test('darwin uses the user\'s Application Support directory', () => {
    expect(claudeDesktopConfigPath('darwin')).toContain(join('Library', 'Application Support', 'Claude', 'claude_desktop_config.json'))
  })

  test('an unsupported platform has no path to offer', () => {
    expect(claudeDesktopConfigPath('linux')).toBeNull()
  })
})

describe('item 3.19 — building and merging the void entry', () => {
  test('the entry uses absolute paths and never npm/npx — command is this node binary itself', () => {
    const entry = buildVoidServerEntry()
    expect(entry.command).toBe(process.execPath)
    expect(entry.args.some((a) => a.includes('stdio.ts'))).toBe(true)
    expect(entry.args.every((a) => !a.includes('npm') && !a.includes('npx'))).toBe(true)
  })

  test('no existing file — starts from an empty config', () => {
    expect(parseExistingConfig(null)).toEqual({})
  })

  test('unparseable JSON is refused, not silently replaced', () => {
    expect(() => parseExistingConfig('{not json')).toThrow(ClaudeDesktopConfigError)
  })

  test('a JSON array or primitive is refused — not an object to merge into', () => {
    expect(() => parseExistingConfig('[1,2,3]')).toThrow(ClaudeDesktopConfigError)
    expect(() => parseExistingConfig('"just a string"')).toThrow(ClaudeDesktopConfigError)
  })

  test('adding the void entry preserves every other server already configured', () => {
    const existing = { mcpServers: { other: { command: 'whatever' } }, someOtherTopLevelKey: true }
    const updated = withVoidServerAdded(existing)
    expect(updated.someOtherTopLevelKey).toBe(true)
    expect((updated.mcpServers as any).other).toEqual({ command: 'whatever' })
    expect((updated.mcpServers as any).void).toEqual(buildVoidServerEntry())
  })

  test('removing the void entry keeps every other server, and no-ops if void was never there', () => {
    const existing = { mcpServers: { other: { command: 'whatever' }, void: { command: 'old' } } }
    const removed = withVoidServerRemoved(existing)
    expect((removed.mcpServers as any).void).toBeUndefined()
    expect((removed.mcpServers as any).other).toEqual({ command: 'whatever' })

    const noVoidToBeginWith = { mcpServers: { other: { command: 'whatever' } } }
    expect(withVoidServerRemoved(noVoidToBeginWith)).toEqual(noVoidToBeginWith)
  })
})

describe('item 3.19 — connectClaudeDesktop / disconnectClaudeDesktop (real file I/O)', () => {
  let dir: string
  let configPath: string
  let originalAppData: string | undefined

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'void-claude-desktop-'))
    originalAppData = process.env.APPDATA
    process.env.APPDATA = dir
    configPath = join(dir, 'Claude', 'claude_desktop_config.json')
  })

  afterEach(async () => {
    if (originalAppData === undefined) delete process.env.APPDATA
    else process.env.APPDATA = originalAppData
    await rm(dir, { recursive: true, force: true })
  })

  test('no existing file — creates the directory and file with just the void entry', async () => {
    const result = await connectClaudeDesktop('win32')
    expect(result.configPath).toBe(configPath)
    const written = JSON.parse(await readFile(configPath, 'utf-8'))
    expect(written.mcpServers.void).toEqual(buildVoidServerEntry())
  })

  test('an existing file with other servers keeps them, and a backup is made', async () => {
    await mkdir(join(dir, 'Claude'), { recursive: true })
    await writeFile(configPath, JSON.stringify({ mcpServers: { other: { command: 'kept' } } }))

    await connectClaudeDesktop('win32')
    const written = JSON.parse(await readFile(configPath, 'utf-8'))
    expect(written.mcpServers.other).toEqual({ command: 'kept' })
    expect(written.mcpServers.void).toEqual(buildVoidServerEntry())

    const siblings = await readdir(join(dir, 'Claude'))
    expect(siblings.some((name) => name.startsWith('claude_desktop_config.json.backup-'))).toBe(true)
  })

  test('an unparseable existing file is left untouched', async () => {
    await mkdir(join(dir, 'Claude'), { recursive: true })
    await writeFile(configPath, '{not json')

    await expect(connectClaudeDesktop('win32')).rejects.toThrow(ClaudeDesktopConfigError)
    expect(await readFile(configPath, 'utf-8')).toBe('{not json')
  })

  test('disconnect removes only the void entry, keeping everything else', async () => {
    await mkdir(join(dir, 'Claude'), { recursive: true })
    await writeFile(configPath, JSON.stringify({ mcpServers: { other: { command: 'kept' }, void: { command: 'old' } } }))

    await disconnectClaudeDesktop('win32')
    const written = JSON.parse(await readFile(configPath, 'utf-8'))
    expect(written.mcpServers.void).toBeUndefined()
    expect(written.mcpServers.other).toEqual({ command: 'kept' })
  })

  test('disconnect with no existing file at all is a harmless no-op', async () => {
    const result = await disconnectClaudeDesktop('win32')
    expect(result.configPath).toBeNull()
  })
})
