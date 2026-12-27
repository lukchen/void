import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import 'dotenv/config'
import pg from 'pg'

const { Client } = pg

// Single place that knows how to get a healthy Postgres *server* running
// — not any one database on it. Wired as the `premigrate` hook (`npm run
// migrate`, `npm run dev`) and, via `premigrate:test`, ahead of
// ensure-test-db.mjs too, so nothing has to ask for a manual step first.
// Idempotent and fast once it's already up, whatever is actually serving
// DATABASE_URL — Docker, a native install, or (on a Windows box with no
// Docker, see plan/history.md 2026-12-24) a Postgres running inside WSL,
// which WSL2 forwards to Windows' own `localhost` automatically.
const databaseUrl = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/void'

async function isReachable() {
  const client = new Client({ connectionString: databaseUrl })
  try {
    await client.connect()
    await client.end()
    return true
  } catch {
    return false
  }
}

async function waitUntilReachable(attempts) {
  for (let i = 0; i < attempts; i++) {
    if (await isReachable()) return true
    await sleep(1000)
  }
  return false
}

if (await isReachable()) process.exit(0)

try {
  execFileSync('docker', ['compose', 'up', '-d', '--wait', '--wait-timeout', '180'], { stdio: 'inherit' })
  process.exit(0)
} catch {
  // Docker isn't installed/running — fall through to the WSL fallback below.
}

if (process.platform === 'win32') {
  try {
    // Postgres runs as a systemd service inside WSL (enabled, so this is
    // usually a no-op nudge rather than a real start) — systemd gives it a
    // clean shutdown/restart and auto-recovery on crash instead of the
    // abrupt kill (and occasional WAL corruption) a bare WSL instance
    // produces. That alone doesn't keep WSL's own VM alive, though: with
    // no process attached, WSL tears the VM down within roughly a minute
    // of idling, taking Postgres with it — fatal for a long-running `npm
    // run dev`. A detached, unref'd process that just stays attached
    // keeps the VM up for as long as anyone might need it; only spawned
    // here, when we actually had to bring Postgres up from cold, so a
    // healthy `npm run dev`/`npm test` in a row doesn't pile up copies.
    execFileSync('wsl', ['-u', 'root', '--', 'systemctl', 'start', 'postgresql'], { stdio: 'inherit' })
    if (await waitUntilReachable(30)) {
      spawn('wsl', ['--', 'sleep', 'infinity'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
      process.exit(0)
    }
  } catch {
    // No WSL distro with Postgres set up either — fall through to the error.
  }
}

console.error('\nCould not bring up Postgres.')
console.error('Tried: connecting to DATABASE_URL directly, `docker compose up`, and (on Windows) starting Postgres inside WSL.')
console.error('Set up one of these — Docker, or a native/WSL Postgres reachable at DATABASE_URL — then retry.')
process.exit(1)
