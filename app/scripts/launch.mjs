import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { appDir, codeVersion, get, hashFile, isHealthy, isPortTaken, logPath, runningInstance, stateDir, stopInstance, url } from './void-process.mjs'

// Item 3.46: what `Start Void.cmd` runs. Its window shows progress and then
// closes; Void itself keeps running out of sight until Stop Void.cmd, the
// button in Settings, or shutting down the computer. Double-clicking again
// only opens the browser — unless Void was updated in the meantime, in which
// case the old one is replaced and the database brought up to date.
const background = process.argv.includes('--background')

class LaunchError extends Error {}

function say(zh, en) {
  console.log(`${zh} / ${en}`)
}

function openBrowser(target = url) {
  if (background) return
  if (process.platform === 'win32') spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref()
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [target], { detached: true, stdio: 'ignore' }).unref()
}

function run(command, zh, en) {
  if (spawnSync(command, { cwd: appDir, stdio: 'inherit', shell: true }).status !== 0) throw new LaunchError(`${zh}\n${en}`)
}

function remembered(name) {
  const path = join(stateDir, name)
  return existsSync(path) ? readFileSync(path, 'utf-8') : null
}

function installIfNeeded() {
  const wanted = hashFile(join(appDir, 'package.json'))
  if (existsSync(join(appDir, 'node_modules')) && remembered('installed') === wanted) return
  say('正在安装需要的组件，请稍候……', 'Installing what Void needs, please wait...')
  run('npm install --no-audit --no-fund --loglevel=error', '安装失败。请检查网络，然后重试。', 'Installation failed. Check the internet connection, then try again.')
  writeFileSync(join(stateDir, 'installed'), wanted)
}

function buildIfNeeded(version) {
  if (existsSync(join(appDir, 'web', 'dist', 'index.html')) && remembered('built') === version) return
  say('正在准备页面……', 'Preparing the pages...')
  run('npm run build --silent -- --logLevel warn', '页面没有准备好，Void 没有启动。', 'The pages could not be built, so Void was not started.')
  writeFileSync(join(stateDir, 'built'), version)
}

function startServer(version) {
  if (existsSync(logPath)) renameSync(logPath, `${logPath}.previous`)
  const log = openSync(logPath, 'a')
  const tsx = join(appDir, 'node_modules', 'tsx', 'dist')
  // node itself rather than npm/npx: each of those would open its own window.
  const child = spawn(process.execPath, ['--require', join(tsx, 'preflight.cjs'), '--import', pathToFileURL(join(tsx, 'loader.mjs')).href, 'src/index.ts'], {
    cwd: appDir,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, VOID_MANAGED: '1', VOID_CODE_VERSION: version },
  })
  closeSync(log)
  child.unref()
  return child
}

async function waitUntilHealthy(child) {
  let exited = false
  child?.once('exit', () => (exited = true))
  for (let i = 0; i < 180; i++) {
    if (await isHealthy()) return
    if (exited) break
    await sleep(500)
  }
  const tail = existsSync(logPath) ? readFileSync(logPath, 'utf-8').trimEnd().split('\n').slice(-15).join('\n') : ''
  throw new LaunchError(`Void 没能启动。下面是它最后的记录：\nVoid could not start. Its last messages:\n\n${tail}\n\n${logPath}`)
}

// Two impatient double-clicks: the second waits for the first.
function takeLock() {
  const path = join(stateDir, 'starting')
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' })
      process.once('exit', () => rmSync(path, { force: true }))
      return true
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const pid = Number(readFileSync(path, 'utf-8'))
      try {
        if (pid > 0) {
          process.kill(pid, 0)
          return false
        }
      } catch {
        // The launcher that wrote it is gone.
      }
      rmSync(path, { force: true })
    }
  }
  return false
}

async function launch() {
  mkdirSync(stateDir, { recursive: true })
  if (!takeLock()) {
    say('Void 正在启动，请稍候……', 'Void is already starting, please wait...')
    await waitUntilHealthy(null)
    return openBrowser()
  }

  const version = codeVersion()
  const instance = await runningInstance()
  if (instance && !(instance.managed && instance.ours)) {
    // `npm run dev`, in its own window: its pages are on Vite's port.
    const dev = (await get('http://localhost:5173')) !== null
    return openBrowser(dev ? 'http://localhost:5173' : url)
  }
  if (instance?.codeVersion === version) return openBrowser()
  if (!instance && (await isPortTaken())) {
    throw new LaunchError(`另一个程序占用了 Void 需要的端口，或者旧的 Void 窗口还开着。请关掉它，然后重试。（${url}）\nAnother program, or an older Void window, is using the port Void needs. Close it, then try again.`)
  }

  installIfNeeded()
  buildIfNeeded(version)
  if (instance) {
    say('Void 已更新，正在重新启动……', 'Void was updated, restarting...')
    await stopInstance(instance)
  } else {
    say('正在启动 Void，请稍候……', 'Starting Void, please wait...')
  }
  run('npm run migrate --silent', '数据库没有启动，Void 没有启动。', 'The database could not be started, so Void was not started.')
  await waitUntilHealthy(startServer(version))
  openBrowser()
}

try {
  await launch()
} catch (error) {
  console.error(`\n${error instanceof LaunchError ? error.message : (error.stack ?? error)}\n`)
  process.exitCode = 1
}
