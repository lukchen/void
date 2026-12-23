# app/

Void's product code. See `plan/plan.md` for why; this is how.

## Setup

```bash
cp .env.example .env          # adjust DATABASE_URL if needed
docker compose up -d          # Postgres 16 + pgvector + Apache AGE
npm install
npm run migrate
npm test
```

## Commands

```bash
npm run dev         # local Hono server on :3000
npm test            # unit tests
npm run test:watch  # during development
npm run typecheck
npm run migrate     # apply pending migrations
npm run db:generate # generate a migration from src/db/schema.ts changes
```
