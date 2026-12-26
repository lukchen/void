import { spawn } from 'node:child_process'

// Item 3.10: "started by the same `npm run dev`" — the API (Hono, with
// HMR via tsx watch) and the web app (Vite's own dev server, for React
// Fast Refresh) are two separate processes; this just starts both and
// keeps them tied together, so neither can be left running alone by
// accident. No new dependency (e.g. `concurrently`) — spawning two child
// processes is a dozen lines, and this is the only place that needs it.
const children = [
  spawn('npx', ['tsx', 'watch', 'src/index.ts'], { stdio: 'inherit', shell: true }),
  spawn('npx', ['vite', '--config', 'web/vite.config.ts'], { stdio: 'inherit', shell: true }),
]

let shuttingDown = false
function shutdown(code) {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of children) child.kill()
  process.exit(code ?? 0)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
for (const child of children) {
  child.on('exit', (code) => shutdown(code ?? 0))
}
