import { execFileSync } from 'node:child_process'

// Single place that knows how to get a healthy Postgres running. Wired as
// the `premigrate` hook so `npm run migrate`, `npm test` and `npm run dev`
// all bring the database up themselves instead of asking for a manual
// `docker compose up` first. Idempotent and fast once it's already up.
try {
  execFileSync(
    'docker',
    ['compose', 'up', '-d', '--build', '--wait', '--wait-timeout', '180'],
    { stdio: 'inherit' },
  )
} catch {
  console.error('\nCould not bring up Postgres via `docker compose`.')
  console.error('Make sure Docker (or Docker Desktop) is installed and running, then retry.')
  process.exit(1)
}
