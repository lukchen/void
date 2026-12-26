import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export class ClaudeDesktopConfigError extends Error {}

// Claude Desktop's own config file location — Windows and macOS are the
// two platforms it ships for; anywhere else there is nothing to find, and
// the README's manual-JSON instructions are what the owner falls back to.
export function claudeDesktopConfigPath(platform: NodeJS.Platform = process.platform): string | null {
  if (platform === 'win32') {
    const appData = process.env.APPDATA
    return appData ? join(appData, 'Claude', 'claude_desktop_config.json') : null
  }
  if (platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  }
  return null
}

// Item 3.19: "the written entry must not depend on the working
// directory... Launch node with absolute paths to tsx and stdio.ts" —
// the exact invocation tsx's own CLI uses under the hood, so there is no
// `npm`/`npx` wrapper printing non-protocol text to stdout and corrupting
// the MCP stdio stream, and no reliance on Claude Desktop's own working
// directory to find this checkout.
export function buildVoidServerEntry(): { command: string; args: string[] } {
  // this file: app/src/mcp/claude-desktop-config.ts — ../../ is app/.
  const appDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const tsxDir = join(appDir, 'node_modules', 'tsx', 'dist')
  const stdioPath = join(appDir, 'src', 'mcp', 'stdio.ts')
  return {
    command: process.execPath,
    args: ['--require', join(tsxDir, 'preflight.cjs'), '--import', pathToFileURL(join(tsxDir, 'loader.mjs')).href, stdioPath],
  }
}

type JsonConfig = Record<string, unknown>

// "changes nothing if the existing file cannot be parsed" — throws
// rather than returning a fallback, so the caller never proceeds to
// write anything on top of content it couldn't understand.
export function parseExistingConfig(raw: string | null): JsonConfig {
  if (raw === null) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ClaudeDesktopConfigError('The existing Claude Desktop config is not valid JSON — nothing was changed. Edit it by hand instead.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ClaudeDesktopConfigError('The existing Claude Desktop config is not a JSON object — nothing was changed. Edit it by hand instead.')
  }
  return parsed as JsonConfig
}

// "adds only the void entry... keeps everything already there."
export function withVoidServerAdded(config: JsonConfig): JsonConfig {
  const mcpServers = { ...((config.mcpServers as JsonConfig | undefined) ?? {}), void: buildVoidServerEntry() }
  return { ...config, mcpServers }
}

// "A remove button undoes it" — only the void entry, same preservation
// of everything else.
export function withVoidServerRemoved(config: JsonConfig): JsonConfig {
  const mcpServers = config.mcpServers as JsonConfig | undefined
  if (!mcpServers || typeof mcpServers !== 'object') return config
  const { void: _removed, ...rest } = mcpServers
  return { ...config, mcpServers: rest }
}

async function backup(configPath: string): Promise<void> {
  if (existsSync(configPath)) {
    await copyFile(configPath, `${configPath}.backup-${Date.now()}`)
  }
}

export async function connectClaudeDesktop(platform: NodeJS.Platform = process.platform): Promise<{ configPath: string }> {
  const configPath = claudeDesktopConfigPath(platform)
  if (!configPath) {
    throw new ClaudeDesktopConfigError('Automatic setup is not available on this operating system. Follow the README instead.')
  }

  const raw = existsSync(configPath) ? await readFile(configPath, 'utf-8') : null
  const existing = parseExistingConfig(raw)
  const updated = withVoidServerAdded(existing)

  await mkdir(dirname(configPath), { recursive: true })
  await backup(configPath)
  await writeFile(configPath, JSON.stringify(updated, null, 2), 'utf-8')
  return { configPath }
}

export async function disconnectClaudeDesktop(platform: NodeJS.Platform = process.platform): Promise<{ configPath: string | null }> {
  const configPath = claudeDesktopConfigPath(platform)
  if (!configPath || !existsSync(configPath)) return { configPath: null }

  const raw = await readFile(configPath, 'utf-8')
  const existing = parseExistingConfig(raw)
  const updated = withVoidServerRemoved(existing)

  await backup(configPath)
  await writeFile(configPath, JSON.stringify(updated, null, 2), 'utf-8')
  return { configPath }
}
