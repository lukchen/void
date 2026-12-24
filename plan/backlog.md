# Backlog — Stage 1: Data Foundation

> Rewritten 2026-12-23 for `plan/plan.md` v1.3. The previous Stage 1 was written against
> the old seven-stage plan and is superseded.
>
> Ordered. Work the top `todo` item. See "Picking up work" in `CLAUDE.md`.
> Status values: `todo` → `in progress` → `in review` → `done` (human sets `done`).

**Stage 1 is finished when:** Claude, through generated tools and without writing SQL, can
create and query NoodleFan's ingredients, suppliers, quotes, recipes, dishes, channels,
orders and expenses; every value traces back to its source; risky writes wait in `pending`;
and anything written can be undone.

**Stage 1 is explicitly NOT:** blocks, metrics, dashboards, bulk import, invoice
extraction, or any UI beyond what is needed to approve a pending write. Those are Stages
2–5. If an item tempts you toward them, stop and say so in the PR.

---

## 1.1 — Scaffolding and CI · `done`

Stand up `app/` so every later item has somewhere to land.

- Hono + Drizzle + Zod + Vitest; `npm test`, `npm run typecheck`, `npm run migrate`
- Postgres 16 with `pgvector` and Apache AGE enabled in the same instance, created by
  migration, not by hand
- CI (already present) runs migrations against the service container and goes green
- One smoke test that opens a connection, runs a migration, and reads back a `numeric`
  value of `3.46` as the exact string `"3.46"`

**Acceptance:** fresh clone → `npm install && npm run migrate && npm test` passes with no
manual steps. CI green on the PR.

---

## 1.2 — Semantic catalog v1 · `done`

The catalog is the thing the AI reads first. Build it before anything it describes.

- Catalog tables: entity types, fields (with type, unit, required, description), relations,
  units, and their human-readable descriptions — all rows, all carrying `tenant_id`
- A Zod schema defines a catalog entry once; types and validation derive from it (rule 2)
- Registering a new entity type is an insert, not a migration (rule 3)
- Bilingual descriptions (zh/en) stored side by side, neither one normalised away (rule 11)

**Acceptance:** register an entity type "酸萝卜批次 / pickled radish batch" with fields
(腌制日期, 重量 kg, 配方) through the catalog API alone, with no migration and no deploy,
and read it back with both language labels intact.

---

## 1.3 — Core tables v1 · `done`

The eight default entities, strongly typed, and registered in the catalog in the same
format as everything else.

- `ingredients`, `suppliers`, `quotes`, `recipes`, `dishes`, `channels`, `orders`,
  `expenses`
- Money and weight are `numeric` (rule 1); `tenant_id` on every table (rule 7)
- Recipes reference recipes (a dish uses a sub-recipe) — a self-referencing structure a
  recursive CTE can walk
- Each table's description is inserted into the catalog, so the AI sees one uniform map

**Acceptance:** load real NoodleFan data — 牛腩 at `$3.46/lb` from one supplier, the quote
sheet with one ingredient priced by five suppliers, 江西腌萝卜 as a sub-recipe used by a
dish, and 台北卤肉饭 as one pot yielding 20 servings. A recursive query returns the full
ingredient tree of a dish. No float appears anywhere in the path.

---

## 1.4 — Raw files and provenance · `done`

Every number must be traceable before anyone starts trusting numbers.

- `raw_files`: invoice photos, platform reports (the Fantuan settlement xlsx is the test
  case), spreadsheets, voice transcripts — stored with source and timestamp, never mutated
- A provenance reference on every business value: which raw file, which row or line
- Values entered by hand carry provenance too (`manual`, who, when) — no value is
  source-less

**Acceptance:** the `$3.46/lb` on 牛腩 resolves, through one API call, to the stored
invoice file and the line within it. Deleting is impossible; a raw file can only be
superseded.

---

## 1.5 — Pending queue, confirmation and undo · `done`

Rule 8 and rule 9, implemented once, for every writer — kernel, AI, and later, blocks.

- All writes go through one path that records an undoable change record
- Risk tiers declared as catalog data, not as `if` statements: low (new ingredient) auto-
  approves; high (price, allergens, anything outbound) waits for a human
- Approve / reject / undo endpoints; undo restores the prior value and is itself recorded

**Acceptance:** an AI-initiated new ingredient appears immediately; an AI-initiated price
change on 招牌江西炒年糕 sits in `pending` and does not affect any read until approved.
Undoing the approved change restores the old price, and the history shows both events.

---

## 1.6 — Graph layer · `done`

User- and AI-created entities and relations, without migrations.

- Entities and relations registered in the catalog (1.2) and stored in the graph layer
- Queryable together with core tables in one request
- `tenant_id` enforced on both nodes and edges

**Acceptance:** create 员工 and 设备 entity types and link "切肉机 KWS SL-48" to the prep
task that uses it, with no migration. A single query returns a dish plus the equipment
used in its prep.

---

## 1.7 — Vector index and entity resolution · `todo` (blocked)

So that 牛腩, "beef brisket" and the supplier's product code are understood to be one
thing.

**Blocked (2026-12-24):** the acceptance case needs real cross-lingual semantic
embeddings (牛腩 ↔ "beef brisket" share no characters) — no dependency-free local
algorithm can do that. That means picking an external embedding API and getting an API
key, which is the user's call, not something to guess at. Skipped for now on the user's
instruction; resume once a provider is picked. 1.8 doesn't depend on this item.

- `pgvector` index over ingredient names, invoice text and notes
- A resolution call that returns candidate matches with confidence scores
- Low-confidence matches do not auto-merge — they go to `pending` (1.5)
- Merges are reversible and keep both original strings

**Acceptance:** given the three strings 牛腩 / `BEEF BRISKET BNLS` / the supplier's SKU,
resolution proposes one ingredient with a score. A deliberately wrong candidate (牛腱) is
not auto-merged.

---

## 1.8 — Generate AI tools from the catalog · `done`

The payoff item. Everything above exists so this one can be generated rather than written.

- Tool definitions generated from the catalog (1.2) — not hand-written, and regenerated
  when the catalog changes (rule 2, rule 3)
- Tools cover create / read / update / search across core tables and the graph layer
- **No tool exposes raw SQL** (rule 4)
- Writes route through the pending path (1.5) with their declared risk tier
- Decide and record in `plan/history.md`: MCP server or plain HTTP tool definitions

**Acceptance:** with only the generated tools, Claude adds a new supplier quote for 牛腩,
queries which dishes use 江西腌萝卜, and attempts a price change that correctly lands in
`pending`. Registering a new entity type via 1.2 makes new tools appear with no code
change.

---

## Unsorted

Work that should exist but isn't scheduled. Append here rather than implementing silently.

- Decide deployment target for production (needed before Stage 3). Hosting *dev/CI*
  Postgres on Supabase specifically is settled, not open: the only Supabase project in
  this org is an unrelated live production system (a different NoodleFan app — real
  Stripe orders, customer PII — found and left untouched 2026-12-24, see
  `plan/history.md`). Local dev now runs Postgres via Docker or, lacking that, WSL;
  nothing here depends on Supabase.
- Tenant export (JSON / CSV, including conversation history) — promised in `plan.md` §9
- Seed fixture set from real NoodleFan data, shared by tests and local development
