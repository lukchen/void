---
name: run-void-app
description: Launch and exercise the Void app (app/) end to end — install, bring up Postgres, migrate, seed NoodleFan fixture data, start the dev server, and call the generated AI tools over HTTP. Use whenever a task needs the app actually running (not just typechecked or unit-tested), or when `npm run dev`/`npm test`/`npm run seed` isn't working and the cause might be environment setup rather than application code.
---

# Running the Void app

Everything below assumes `cd app` first (all commands are relative to `app/`, the
product code — see root `CLAUDE.md` for the repo layout and engineering rules).

## The short version

```bash
npm install
npm test          # unit tests; brings up Postgres + migrates its OWN database, never the real one
npm run seed       # idempotent NoodleFan fixture data for tenant 11111111-1111-1111-1111-111111111111
npm run dev        # Hono server on :3000; brings up Postgres + migrates itself
```

`npm test` never touches `DATABASE_URL` — it runs against `TEST_DATABASE_URL` (same
Postgres server, a separate database, `void_test` by default) instead, via the
`pretest` → `migrate:test` → `premigrate:test` hook chain. `src/env.ts` refuses to even
start if the two are ever set to the same database. See `plan/history.md` 2026-12-27
(item 3.27) if you need the detail.

`npm run dev` and `npm test` both bring their own database up first (`scripts/ensure-db.mjs`
for the Postgres *server*, via the `predev`/`premigrate`/`premigrate:test` hooks — `npm
test` additionally runs `scripts/ensure-test-db.mjs` to create `void_test` itself, since
Postgres' own `POSTGRES_DB` only auto-creates the main database). Bringing the server up
tries, in order, and is idempotent/fast once something's already up:

1. Connect directly to `DATABASE_URL` (from `.env`, created from `.env.example` on
   `npm install` if missing) — if that already works, do nothing.
2. `docker compose up` — works if Docker is installed, whether or not it was already
   running.
3. **Windows only, if neither of those worked:** start Postgres inside WSL (see "No
   Docker on this machine" below for what that needs set up once).

If all three fail, it prints an error and exits — nothing silently broken.

## Checking the server is actually up and serving real data

```bash
curl -s http://localhost:3000/health   # {"ok":true}

TENANT="11111111-1111-1111-1111-111111111111"   # the seed script's fixed tenant id
curl -s http://localhost:3000/tools -H "x-tenant-id: $TENANT"   # lists every generated tool

curl -s -X POST http://localhost:3000/tools/search_ingredient \
  -H "x-tenant-id: $TENANT" -H "content-type: application/json" \
  -d '{"name_en":"beef brisket"}'
```

**Non-ASCII (Chinese) request bodies:** passing `牛腩` etc. inline in a shell `-d '...'`
argument can get mangled by shell/tool quoting before curl ever sees it, even though the
app handles UTF-8 fine. Write the JSON to a file first and use `--data-binary @file.json`
if an inline body with Chinese text comes back empty/wrong — don't assume it's an app bug
before ruling that out.

`npm run README.md` (the "Trying it end-to-end with NoodleFan's data" section) has the
fuller set of example calls, including the two-hop "which dishes use 江西腌萝卜" query and
an `update_dish` price change landing in `pending`.

## No Docker on this machine (Windows, no admin rights)

If `docker` isn't installed and there's no admin access to install Docker Desktop (which
needs Hyper-V/WSL2 enabled and usually a reboot), Postgres runs natively inside WSL2
instead — no Docker Engine, no containers, just an apt-installed Postgres. This needs
**no admin rights** and **no reboot** since WSL2 itself only needs to be installed once
(by someone who does have the rights, or it may already be present — `wsl --version`
tells you).

One-time setup per machine, if `wsl -l -v` shows no distro yet:

```powershell
wsl --install -d Ubuntu-24.04 --no-launch
wsl -d Ubuntu-24.04 -u root -- bash -c "printf '[boot]\nsystemd=true\n' > /etc/wsl.conf"
wsl --shutdown
wsl -d Ubuntu-24.04 -u root -- bash -c "apt-get update -qq && apt-get install -y -qq postgresql postgresql-contrib postgresql-16-pgvector"
wsl -d Ubuntu-24.04 -u root -- bash -c "systemctl enable postgresql; systemctl start postgresql; su postgres -c \"psql -c \\\"ALTER USER postgres WITH PASSWORD 'postgres';\\\"\"; su postgres -c 'psql -c \"CREATE DATABASE void;\"'; su postgres -c 'psql -d void -c \"CREATE EXTENSION IF NOT EXISTS vector;\"'; su postgres -c 'psql -c \"CREATE DATABASE void_test;\"'; su postgres -c 'psql -d void_test -c \"CREATE EXTENSION IF NOT EXISTS vector;\"'"
```

Why each piece matters, if something needs debugging:

- **`systemd=true` in `/etc/wsl.conf`** — without a real init system, WSL has nothing
  holding the VM "properly running", and Postgres gets killed abruptly (WAL corruption,
  `pg_ctl: could not start server` on next boot) rather than shut down cleanly. With
  systemd, Postgres runs as a real service: clean shutdown, automatic restart on crash.
  Needs a `wsl --shutdown` + reboot of the WSL instance to take effect — editing the file
  alone isn't enough.
- **`postgresql-16-pgvector`** is the prebuilt Ubuntu package — no compiling pgvector
  from source, unlike the old Docker image this project used to need (see
  `plan/history.md` 2026-12-24).
- **Windows reaches `localhost:5432` automatically** — WSL2 forwards it to the VM with
  zero extra networking config. Don't open `listen_addresses`/`pg_hba.conf` to
  `0.0.0.0/0` to "fix" a connection problem; it isn't the networking, and widening
  Postgres to all interfaces is a real security downgrade for no benefit here.
- **The VM still gets torn down when idle, even with systemd** — WSL kills the whole
  lightweight VM a short while after the last attached `wsl.exe` process disconnects,
  which kills Postgres with it. `scripts/ensure-db.mjs` already handles this: whenever it
  has to cold-start Postgres via WSL, it also spawns a detached, unref'd
  `wsl -- sleep infinity` to keep one session attached for as long as anyone might need
  the database, so a long-running `npm run dev` doesn't have its connections cut out from
  under it mid-session. You should not need to do this by hand — if you see `ECONNREFUSED`
  from a Postgres client after the app had been idle a while, that means something bypassed
  `ensure-db.mjs` (e.g. a raw `node` script connecting straight to `DATABASE_URL`); just
  re-run `npm run dev`/`npm test`/`npm run seed` and it'll bring Postgres back.
- This does **not** survive a Windows reboot or logging out, by design — making it do
  that would mean installing a machine-level autostart (a Scheduled Task or service),
  which is a bigger, more persistent change than "make `npm run dev` work" calls for.
  If a coworker wants that, it's a deliberate choice to make with them, not something to
  set up silently.

## If something's actually broken vs. just not set up

- `npm test`/`npm run dev` hanging or failing immediately with no Postgres-related error
  at all → check `npm run typecheck` first; could be a real code problem, not environment.
- Postgres-related connection errors → work through the three `ensure-db.mjs` steps above
  by hand (`docker compose up`, or the WSL one-time setup) to see which one is missing.
- `npm run seed` or `npm test` failing with a **constraint violation** in the Postgres log
  that doesn't match anything the test/seed script should be inserting → check whether
  it's from an unrelated test running moments earlier in the same log (Postgres logs every
  constraint violation regardless of whether the client caught it, e.g. a test that
  deliberately checks a constraint rejects bad input) before assuming it's a new bug.
