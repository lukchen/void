# Backlog

Ordered. Take the top item whose status is `todo`.

**Status values**: `todo` → `in progress` → `in review` → `done`
When you start an item, change its status to `in progress` and commit that change with your first commit on the branch. When the PR is open, set `in review`. The human sets `done` after merge.

**Rules for working an item**
- One item = one branch = one PR. Do not bundle items.
- `CLAUDE.md` hard rules are binding. Re-read them before starting.
- Write the tests first for anything touching money, units, or recipe scaling.
- If an item's spec is ambiguous or an acceptance case doesn't fit the design, **stop and say so in the PR description** instead of guessing. A wrong model is more expensive than a delayed one.
- If you discover work that should exist but isn't listed, append it to "Unsorted" at the bottom rather than silently doing it.

---

## Stage 1 — Core data

Goal of the stage: every kitchen number lives in Postgres and basic questions can be answered — "what does the fried noodle cost", "what did we sell on each platform".

---

### 1.1 — Project scaffolding
**status:** todo

Set up `app/` as a real TypeScript project so later items have somewhere to land.

- TypeScript strict mode, ESM
- Vitest configured with coverage
- Drizzle + `postgres` driver wired to a `DATABASE_URL` env var
- `.env.example` committed; `.env` git-ignored
- `npm run db:migrate` script
- A `docker-compose.yml` for a local Postgres 16, or documented instructions for running one — developer should get a working DB in one command
- Lint/format (Biome or ESLint+Prettier — pick one, justify briefly in `plan/decisions.md`)

**Acceptance**
- [ ] `npm install && npm test` green from a clean clone
- [ ] `npm run typecheck` green
- [ ] `npm run db:migrate` runs against a local Postgres and exits 0
- [ ] CI still green

---

### 1.2 — Units and conversion
**status:** todo

The foundation everything else sits on. Pure logic, no database yet.

- Base units: `g`, `ml`, `each`
- **Density conversion**: a unit like `ml` converts to `g` only when the ingredient has a density (oil 0.92 g/ml, soy sauce 1.15, water 1.0)
- **Pack conversion**: "50 lb bag", "6 × 2 lb case", "30 dozen" → base units
- Imperial ↔ metric: lb, oz, gal, qt, fl oz
- All arithmetic on `numeric`/decimal. No float anywhere.
- Conversion failure is an explicit error, never a silent guess ("cannot convert ml to g: ingredient has no density")

**Acceptance**
- [ ] `50 lb` → `22679.6 g` (within rounding tolerance, documented)
- [ ] `1 gal` of oil → grams, using density
- [ ] `ml → g` for an ingredient with no density returns a typed error
- [ ] `30 dozen eggs` → 360 each
- [ ] Round-trip conversions do not drift (convert and convert back, assert exact)
- [ ] 100% test coverage on this module — it is the one place where a bug is invisible and expensive

---

### 1.3 — Ingredient and supplier quote schema
**status:** todo

First real tables.

`ingredient`
- `tenant_id`, id, name_zh, name_en, aliases (text[])
- `base_unit` (g | ml | each)
- `density` (nullable numeric, g per ml)
- `yield_pct` (nullable numeric — purchased weight to usable weight)
- `allergens` (text[])
- `custom` (jsonb)
- `category_id` → user-defined category tree (self-referencing table, nothing preset)

`supplier` / `supplier_quote`
- Quote: ingredient, supplier, pack description, pack size + unit, pack price, `preferred` flag, `quoted_at`
- **Append-only.** Never update a quote row; a price change is a new row.
- Derived: price per base unit, computed from pack size via 1.2

**Acceptance**
- [ ] Load NoodleFan's real quote sheet: beef brisket from RD and US Foods across three pack sizes, with correct per-lb and per-gram unit prices
- [ ] Two quotes for the same ingredient on different dates both persist; "current price" resolves to the newest preferred one
- [ ] Migration runs clean on fresh Postgres 16
- [ ] No float columns anywhere in the migration (assert this in a test that reads `information_schema`)

---

### 1.4 — Recipe schema with nesting and versioning
**status:** todo

The hard one. Take time here.

- `recipe`: tenant, name, `yield_qty` + `yield_unit`, `version`, `is_sub_recipe`
- `recipe_line`: references **either** an ingredient **or** another recipe, plus quantity and unit
- **Versioning**: editing a recipe creates a new version. Old versions remain readable so historical cost snapshots stay valid.
- **Cycle detection at write time** — a recipe cannot contain itself transitively. Return a clear error naming the cycle path.
- Recursive resolution: flatten a recipe tree to ingredient-level quantities

**Acceptance**
- [ ] **Jiangxi pickled radish** models correctly: radish with yield loss from salting, seasoning brine as a sub-recipe, and scaling to an arbitrary input weight reproduces the known table (6500 g radish → 4875 g water, 780 g rock sugar, 195 g salt, 1950 g white vinegar)
- [ ] **Taipei braised pork rice**: one pot yields 20 servings; the dish references one serving; per-serving ingredient quantities come out right
- [ ] A recipe referencing itself (directly or through two hops) is rejected with the cycle path in the error
- [ ] Editing a recipe does not change what a previously resolved version returns

---

### 1.5 — Dish schema
**status:** todo

- `dish`: tenant, name_zh/en, references a recipe version, `listed` state
- Modifiers: spice level (required-choose-one), removals (multi), add-ons with price deltas
- Packaging: dishes reference packaging materials, which are ingredients with a cost
- Per-channel pricing: the same dish has different prices on dine-in / pickup / each delivery platform
- **No stored cost column.** Cost is computed.

**Acceptance**
- [ ] NoodleFan's current menu loads: the fried rice noodle with its spice levels, removals, and add-ons
- [ ] The same dish carries different prices for pickup vs a delivery platform
- [ ] Attempting to write a cost value fails at the type level (there is nowhere to put it)

---

### 1.6 — Cost computation
**status:** todo

First thing with real user value.

- Resolve a recipe tree → ingredient quantities → current supplier prices → cost
- Include packaging
- Apply yield loss correctly: cost is based on **purchased** quantity, recipes are written in **usable** quantity
- Return a breakdown, not just a number: every line with its quantity, unit price, source quote id, and subtotal
- Handle missing data explicitly: "cannot compute, ingredient X has no quote" — never silently treat it as zero

**Acceptance**
- [ ] Cost of the fried rice noodle matches a hand calculation, documented in the test
- [ ] Breakdown links each line to the quote row it used
- [ ] An ingredient with no price produces an explicit incomplete result, not a wrong number
- [ ] Changing a supplier quote changes the computed cost on the next call

---

### 1.7 — Channel margin
**status:** todo

The number that should make an owner sit up.

- Per-channel fee model: commission %, flat fees, tax handling
- Net revenue per dish per channel = price − commission − fees − tax passthrough
- Margin = net revenue − cost (including packaging)
- Flag dishes losing money on a channel

**Acceptance**
- [ ] Given a 28% commission, correctly shows a dish that is profitable for pickup and unprofitable on that platform
- [ ] Fee model is data, not hardcoded — a new platform is a row, not a code change

---

### 1.8 — Bulk import and AI extraction
**status:** todo

The cold-start problem. Without this, no second restaurant ever adopts this.

- Import ingredients and quotes from CSV/Excel
- `raw` layer: store the original file/image with source and timestamp, never mutate
- AI-assisted extraction from an invoice or quote sheet into structured rows
- Entity resolution: map "牛腩" / "beef brisket" / "Ibp Choice 120 Deckle Off #6996065" to one ingredient, with a confidence score
- Low confidence goes to a pending queue for human confirmation; confirmed mappings are remembered

**Acceptance**
- [ ] NoodleFan's existing quote spreadsheet imports end to end
- [ ] A second import of the same file does not duplicate rows (idempotent)
- [ ] An unmatched supplier item surfaces as pending rather than creating a stray ingredient

---

## Unsorted

Append things discovered along the way. Do not implement from this section without it being promoted into a numbered item first.
