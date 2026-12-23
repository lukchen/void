# app/

Void's product code. See `plan/plan.md` for why; this is how.

## Setup

Needs Docker running; everything else is automatic.

```bash
npm install
npm run dev   # or: npm test
```

`npm install` creates `.env` from `.env.example` if it's missing. `npm run dev` and
`npm test` both bring up Postgres (16, with `pgvector` + Apache AGE) via `docker compose`,
wait for it to be healthy, and apply migrations before running — no manual Docker or
migration step.

## Commands

```bash
npm run dev         # local Hono server on :3000 (auto: db up, migrate)
npm test            # unit tests (auto: db up, migrate)
npm run test:watch  # during development (auto: migrate; assumes `npm run up` already ran)
npm run typecheck
npm run up          # just bring up Postgres, without running anything against it
npm run migrate     # apply pending migrations (auto: db up)
npm run db:generate # generate a migration from src/db/schema.ts changes
```
