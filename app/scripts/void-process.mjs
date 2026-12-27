import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { connect } from 'node:net'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

// Item 3.46: shared by launch.mjs and stop.mjs. Node built-ins only — this
// runs before `npm install` has ever happened.
export const appDir = join(dirname(fileURLToPath(import.meta.url)), '..')
export const stateDir = join(appDir, '.void')
export const logPath = join(stateDir, 'void.log')

function readPort() {
  if (process.env.PORT) return Number(process.env.PORT)
  const envPath = join(appDir, '.env')
  const line = existsSync(envPath) ? readFileSync(envPath, 'utf-8').match(/^\s*PORT\s*=\s*"?(\d+)/m) : null
  return line ? Number(line[1]) : 3000
}
export const port = readPort()
export const url = `http://localhost:${port}`

// Not `fetch`: it keeps its connection open, which on Windows makes node
// crash or linger when a short script like this one ends.
export function get(target) {
  return new Promise((resolve) => {
    const req = request(target, { agent: false, timeout: 2000 }, (response) => {
      let body = ''
      response.setEncoding('utf-8')
      response.on('data', (chunk) => (body += chunk))
      response.on('end', () => resolve(response.statusCode === 200 ? body : null))
      response.on('error', () => resolve(null))
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(null))
    req.end()
  })
}

async function getJson(path) {
  try {
    return JSON.parse(await get(`http://127.0.0.1:${port}${path}`))
  } catch {
    return null
  }
}

export async function isHealthy() {
  return (await getJson('/health'))?.ok === true
}

// Null when nothing answers, or what answers is not a Void that knows this
// question. Only a Void from this same folder is ever stopped or restarted.
export async function runningInstance() {
  const info = await getJson('/local/instance')
  return info?.app === 'void' ? { ...info, ours: relative(info.appDir, appDir) === '' } : null
}

export function isPortTaken() {
  return new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' })
    socket.once('connect', () => (socket.destroy(), resolve(true)))
    socket.once('error', () => resolve(false))
  })
}

export async function stopInstance(instance) {
  process.kill(instance.pid)
  for (let i = 0; i < 40; i++) {
    if (!(await isPortTaken())) return
    await sleep(250)
  }
  throw new Error('Void 没有停下来，请重启电脑后再试。/ Void did not stop. Restart the computer and try again.')
}

function* files(path) {
  for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name === 'dist' || entry.name === 'node_modules') continue
    const full = join(path, entry.name)
    if (entry.isDirectory()) yield* files(full)
    else yield full
  }
}

export function hashFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

// By content, not date: switching branches back and forth changes dates.
export function codeVersion() {
  const hash = createHash('sha256').update(hashFile(join(appDir, 'package.json')))
  for (const dir of ['src', 'web', 'drizzle']) {
    for (const file of files(join(appDir, dir))) hash.update(relative(appDir, file)).update(hashFile(file))
  }
  return hash.digest('hex').slice(0, 16)
}
