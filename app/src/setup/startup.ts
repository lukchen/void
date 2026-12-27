import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { z } from 'zod'

// Item 3.46: a desktop shortcut and "start with Windows". Both are ordinary
// shortcut files to `Start Void.cmd`, one on the desktop and one in the
// user's own Startup folder: no service, no scheduled task, no admin rights,
// and the owner can delete either by hand.
export const startupInput = z.object({ desktopShortcut: z.boolean(), startWithWindows: z.boolean() })
export type StartupChoice = z.infer<typeof startupInput>

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
// Not "Void.lnk": the Void code editor already uses that name.
const SHORTCUT_NAME = 'Void Restaurant.lnk'

export interface StartupPaths {
  desktopDir: string
  startupDir: string
  // Remembers that the offer was answered. About this computer, not about
  // the business, so it is a file here and not a row in the database.
  answeredFile: string
}

async function runPowerShell(script: string, env: Record<string, string> = {}): Promise<string> {
  const encoded = Buffer.from(`$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`, 'utf16le').toString('base64')
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    windowsHide: true,
    // Values travel as environment variables, never as part of the script.
    env: { ...process.env, ...env },
  })
  return stdout.trim()
}

let cachedPaths: Promise<StartupPaths> | null = null
// Asked of Windows because either folder can be moved (OneDrive does).
export function startupPaths(): Promise<StartupPaths> {
  cachedPaths ??= runPowerShell("[Environment]::GetFolderPath('Desktop'); [Environment]::GetFolderPath('Startup')").then((out) => {
    const [desktopDir, startupDir] = out.split(/\r?\n/)
    if (!desktopDir || !startupDir) throw new Error('Windows did not report the Desktop and Startup folders')
    return { desktopDir, startupDir, answeredFile: join(APP_DIR, '.void', 'startup-offer-answered') }
  })
  cachedPaths.catch(() => (cachedPaths = null))
  return cachedPaths
}

export async function getStartup(paths: StartupPaths): Promise<StartupChoice & { answered: boolean }> {
  return {
    desktopShortcut: existsSync(join(paths.desktopDir, SHORTCUT_NAME)),
    startWithWindows: existsSync(join(paths.startupDir, SHORTCUT_NAME)),
    answered: existsSync(paths.answeredFile),
  }
}

async function setShortcut(dir: string, wanted: boolean, background: boolean): Promise<void> {
  const link = join(dir, SHORTCUT_NAME)
  if (!wanted) {
    if (existsSync(link)) await runPowerShell('Remove-Item -LiteralPath $env:VOID_LINK', { VOID_LINK: link })
    return
  }
  await runPowerShell(
    // Shell.Application, not WScript.Shell: the latter cannot save into a
    // folder with a Chinese name on an English Windows. It edits an existing
    // file, so an empty one is made first.
    '$d=[IO.Path]::GetDirectoryName($env:VOID_LINK); $n=[IO.Path]::GetFileName($env:VOID_LINK); [IO.File]::WriteAllBytes($env:VOID_LINK, @()); ' +
      '$l=(New-Object -ComObject Shell.Application).NameSpace($d).ParseName($n).GetLink; $l.Path=$env:VOID_TARGET; $l.Arguments=[string]$env:VOID_ARGS; ' +
      '$l.WorkingDirectory=$env:VOID_DIR; $l.SetIconLocation($env:VOID_ICON, 0); $l.ShowCommand=[int]$env:VOID_STYLE; $l.Save()',
    {
      VOID_LINK: link,
      VOID_TARGET: join(APP_DIR, '..', 'Start Void.cmd'),
      VOID_ARGS: background ? '--background' : '',
      VOID_DIR: join(APP_DIR, '..'),
      VOID_ICON: join(APP_DIR, 'assets', 'void.ico'),
      // 1 = normal window (shows progress), 7 = minimised, out of the way.
      VOID_STYLE: background ? '7' : '1',
    },
  )
}

export async function setStartup(paths: StartupPaths, choice: StartupChoice): Promise<void> {
  await setShortcut(paths.desktopDir, choice.desktopShortcut, false)
  await setShortcut(paths.startupDir, choice.startWithWindows, true)
  await mkdir(dirname(paths.answeredFile), { recursive: true })
  await writeFile(paths.answeredFile, new Date().toISOString())
}

// What the launcher (scripts/launch.mjs) told this process about itself.
// `managed` is false under `npm run dev`, which has its own window.
export function instanceInfo() {
  return { app: 'void', appDir: APP_DIR, pid: process.pid, managed: process.env.VOID_MANAGED === '1', codeVersion: process.env.VOID_CODE_VERSION ?? null }
}
