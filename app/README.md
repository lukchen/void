# app/

Void's product code. See `plan/plan.md` for why; this is how.

## Setup

```bash
npm install
npm run dev   # or: npm test
```

`npm install` creates `.env` from `.env.example` if it's missing. `npm run dev` and
`npm test` both bring up Postgres (16, with `pgvector`) before running and apply
migrations — no manual DB or migration step. They try, in order: a DATABASE_URL that's
already reachable, `docker compose up` if Docker is installed, and — on Windows, if
neither of those works — starting Postgres inside WSL (see `plan/history.md`
2026-12-24 for why: the graph layer stopped needing Apache AGE, which was the one thing
forcing Docker). Set up whichever of these you have; everything past that is automatic.

## Commands

```bash
npm run dev         # local Hono server on :3000 (auto: db up, migrate)
npm test            # unit tests (auto: db up, migrate)
npm run test:watch  # during development (auto: migrate; assumes `npm run up` already ran)
npm run typecheck
npm run up          # just bring up Postgres, without running anything against it
npm run migrate     # apply pending migrations (auto: db up)
npm run db:generate # generate a migration from src/db/schema.ts changes
npm run seed        # load NoodleFan fixture data (auto: migrate) -- see below
```

## Trying it end-to-end with NoodleFan's data

`npm run seed` wipes and reloads a fixed demo tenant
(`11111111-1111-1111-1111-111111111111`, see `src/db/seed-noodlefan.ts`) with the
project's canonical NoodleFan fixtures: 牛腩 quoted by five suppliers, 江西腌萝卜 as a
sub-recipe with its yield loss and brine ratios, 台北卤肉饭 (one pot, 20 servings), the
dishes built from them, a few channels, orders and expenses. It's representative seed
data in the same shape as NoodleFan's real kitchen, not a digitized copy of actual
invoices -- there's no raw-file ingestion yet (that's Stage 2+).

```bash
npm install
npm run dev    # in one terminal -- starts the server on :3000
npm run seed   # in another -- loads the fixture data
```

Item 3.9: every request needs either a logged-in session or an API token, and an
`x-tenant-id` header naming which business (checked against a real membership, not
trusted on its own). Log in first -- `-c`/`-b` make curl keep the session cookie across
calls:

```bash
TENANT=11111111-1111-1111-1111-111111111111

curl -s -c /tmp/void-cookies -X POST localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email": "owner@noodlefan.local", "password": "change-me-noodlefan"}' | jq

# What tools exist right now -- one create/read/update/search per catalog entity type.
curl -s -b /tmp/void-cookies localhost:3000/tools -H "x-tenant-id: $TENANT" | jq '.tools[].name'

# Find 牛腩's id, then add a sixth supplier quote for it (auto-approved: creating a
# quote is low-risk even though price_per_unit itself is a risk-tiered field).
curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/search_ingredient -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"name_zh": "牛腩"}' | jq

curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/create_quote -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' \
  -d '{"ingredient_id": "<beef brisket id>", "supplier_id": "<any supplier id>", "price_per_unit": "3.50", "unit": "lb", "preferred": false, "quoted_at": "2026-12-23T00:00:00Z"}' | jq

# Which dishes use 江西腌萝卜: search recipe_lines for it, then search dishes for the
# parent recipe -- composing two generated tools, not a hand-written query.
curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/search_recipe -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"name_zh": "江西腌萝卜"}' | jq

curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/search_recipe_line -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"sub_recipe_id": "<pickled radish recipe id>"}' | jq

curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/search_dish -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"recipe_id": "<the recipe id from the line above>"}' | jq

# A price change lands in pending (dish.price is risk-tiered "confirm"), not applied
# immediately -- the response's "status" is "pending", and read_dish still shows the
# old price until it's approved.
curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/update_dish -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"id": "<a dish id>", "price": "15.00"}' | jq

# Only a logged-in owner can approve or reject -- an API token (3.17: how an AI
# connects) never can, even sent alongside a valid owner session.
curl -s -b /tmp/void-cookies -X POST "localhost:3000/change-records/<change id>/approve" \
  -H "x-tenant-id: $TENANT" | jq
```

`npm run business:create` creates a new business with its first owner; `npm run
user:reset-password -- --email=<email> --password=<new password>` resets one (no
public sign-up or password-reset email in v1 -- see `plan/backlog.md` 3.9). An owner
creates and revokes their business's API tokens with `POST /tokens` / `POST
/tokens/:id/revoke` (session-only, never by token) -- the token value is only ever
returned once, at creation.

The full pending-changes queue (list, bulk approve, history, undo) is Stage 3's own
item 3.13, not built yet -- `/change-records/:id/approve` and `.../reject` above are
only enough to gate access correctly ahead of it.
