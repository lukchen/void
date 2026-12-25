# Backlog

> Ordered within each stage. Work the top `todo` item of the earliest stage that has one.
> See "Picking up work" in `CLAUDE.md`.
> Status values: `todo` → `in progress` → `in review` → `done` (human sets `done`).

---

# Stage 1: Data Foundation

> Rewritten 2026-12-23 for `plan/plan.md` v1.3. The previous Stage 1 was written against
> the old seven-stage plan and is superseded.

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

## 1.7 — Vector index and entity resolution · `done`

So that 牛腩, "beef brisket" and the supplier's product code are understood to be one
thing.

**Unblocked (2026-12-25):** was waiting on the user to pick an external embedding
provider (not something to guess at — see the 2026-12-24 block note this supersedes).
User picked **OpenAI (`text-embedding-3-small` or `-large`)**. Needs `OPENAI_API_KEY` in
`app/.env` (gitignored, never committed) and a new field in `src/env.ts`'s schema. 1.8
never depended on this item.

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

# Stage 2: Block Engine

> Scoped 2026-12-25 against `plan/plan.md` §四 item 2 and §二.2's "五种通用积木" /
> "领域积木" tables. Stage 1's catalog already covers entity types, fields, relations and
> units as data; this stage adds **metrics** and **features** as catalog-registered
> concepts (rule 3 names both, but neither exists yet) and the code behind them.
>
> **Ordering is deliberate, not numerical convenience:** `plan/plan.md` §五 names
> "积木抽象过度" (over-abstracted blocks) as a known failure mode, and says each block
> should be validated against NoodleFan's real needs *before* generalizing. So the four
> domain blocks (concrete, code, tested against real numbers) come first; the Block/
> Feature *model* (2.5) is scoped only once a real calculation (dish cost) exists to
> validate it against, not designed up front in the abstract. Do not reorder this to do
> 2.5 first "to unblock the rest" — that's the exact mistake this ordering avoids.

**Stage 2 is finished when:** the four domain blocks exist as tested code, a `Feature` is
a saved/named/toggleable/versioned catalog object whose composed blocks and formula are
visible and user/AI-editable (rule 10), and all five general block types (data,
calculation, view, trigger, output) have a working v1 — exercised by composing dish cost
(the domain blocks) into one actual named Feature, end to end.

**Stage 2 is explicitly NOT:** the default feature packs themselves (成本、菜单、渠道毛利
— that validation work, and the acceptance bar of "can answer 炒粉成本多少", is Stage 4),
dashboards/charts beyond a v1 View block, scenario simulation, alerts tuned to real
thresholds, or platform sync. Those are Stages 4–6. A Stage 2 item should produce a block
that *could* be composed into those, not the composed feature itself.

**Open going in, flagged rather than guessed at:**
- The exact formula DSL for the Calculation block (2.5) — how a user- or AI-defined metric
  references fields, other metrics, and domain blocks. Scope this concretely in 2.5's own
  PR once there's a real metric (dish cost) to design it against, not here. Resolved in
  2.5: no general expression language yet — a fixed, named registry of block kinds (one
  entry, `cost_aggregation`), each validating its own params. Revisit once a second metric
  actually needs arithmetic over more than one block's output.
- Whether View (2.7) and Output (2.9) need any rendering/delivery surface yet, or are pure
  data definitions until a UI/output channel exists to consume them (Stage 6 for outbound
  sync, no frontend work has started at all yet). Current lean: data definition only: a
  View is a stored projection, an Output is a stored template; nothing renders or sends
  anything until something downstream needs to.
- pg-boss (in the stack table, unused so far) is the obvious implementation for Trigger's
  (2.8) scheduled half — confirm that's still right when 2.8 starts, and justify it as a
  new dependency in that PR per `CLAUDE.md`'s stack rules, since nothing has actually
  added it yet.

---

## 2.1 — Domain block: unit conversion · `done`

Weight/volume/count conversion, including density and pack sizes — the first thing cost
calculation needs and the first real test of "logic too easy to get wrong for simple
composition" (`plan/plan.md` §二.2).

- A tested conversion function: weight↔weight, volume↔volume, and volume↔weight via a
  per-ingredient density where one is registered
- Pack-size conversion (e.g. a case of 24 cans → per-can cost)
- Conversion factors are catalog data (rule 3) — registering a new unit or density must
  not need a migration
- Every conversion is exact (rule 1) — no float in the path

**Acceptance:** convert 五花肉's 2000 g recipe-line quantity into `lb` (its quote's unit)
and get the same answer a hand calculation gives to several decimal places, both directly
and chained through an intermediate unit (`g`→`kg`→`lb`); convert a quantity in `ml` for
an ingredient whose registered density differs from another ingredient's, using only that
ingredient's own density. This block converts *quantities* — converting a price-per-unit
(a rate, not a quantity) is item 2.4's job, built on top of this one, not this item's.

---

## 2.2 — Domain block: recipe recursive expansion · `done`

Walk a recipe's tree — including sub-recipes — into a flat ingredient list.

- Given a recipe, recursively expand `recipe_lines` through any `sub_recipe_id` to a flat
  list of `(ingredient, quantity, unit)`, scaled to a target yield
- Cycle detection (a recipe can't be its own ancestor) — fail loudly, don't infinite-loop
- Uses 2.1 to normalize units across the expanded tree where they differ

**Acceptance:** expanding 招牌江西炒年糕 (which uses 江西腌萝卜 as a sub-recipe) returns
年糕 and every ingredient of 江西腌萝卜 (白萝卜、水、冰糖、盐、白醋), correctly scaled, as
one flat list — not the two-hop manual composition item 1.8 already proved is *possible*
by chaining tool calls, but a single tested block call.

---

## 2.3 — Domain block: yield / trim loss, with scale-to-weight · `done`

The canonical fixture named in `CLAUDE.md`'s testing section: 江西腌萝卜's yield loss and
scaling to an arbitrary weight.

- A registered yield-loss ratio (raw weight in → usable weight out) per ingredient or
  recipe step
- Scale a recipe (and its yield-loss-adjusted ingredient quantities) to an arbitrary
  target output weight, not just its originally recorded yield
- Composes with 2.2: scaling happens on the expanded tree, not just the top-level recipe

**Acceptance:** 江西腌萝卜 is recorded at a 6500 g yield; scaling the same recipe to a
requested 1000 g output yields every ingredient line at 1000/6500 of its original
quantity, exactly (rule 1), accounting for the recorded yield-loss ratio rather than
assuming 1:1 raw-to-usable weight.

---

## 2.4 — Domain block: cost aggregation · `done`

The block Stage 4's "炒粉成本多少" acceptance case will actually call. Composes 2.1–2.3
with live ingredient prices (1.3) rather than being its own separate calculation.

- Given a dish (or recipe) and a quantity, aggregate current cost from the **preferred**
  quote per ingredient (1.3), through the expanded + yield-adjusted tree (2.2, 2.3), with
  unit conversion (2.1) wherever a recipe's unit differs from the ingredient's quoted unit
- Current cost always uses *live* prices; rule 6 (historical snapshots are frozen) means
  this block is never used to recompute a past order's recorded cost — flag clearly in
  code/comments so nobody wires it in there later by habit
- The formula (which quote, which conversions, which yield ratios) is inspectable, not a
  black box (rule 5 — one metric, one definition, displayable)

**Acceptance:** 台北卤肉饭's current cost, computed from this block, matches a hand
calculation using 五花肉 and 酱油's preferred quotes, scaled correctly for a 20-serving
pot. Changing a supplier's preferred quote changes the block's answer immediately; it does
not change any already-recorded order's cost (rule 6).

---

## 2.5 — Block & Feature model · `done`

Only scoped now that 2.1–2.4 give something concrete to validate it against — see this
section's header on why this isn't item 2.1.

- A `Feature` is a catalog-registered (rule 3), tenant-scoped, named object: a composition
  of block instances, toggleable on/off, versioned, with its composition and formula
  visible to the user (and editable by the user or the AI)
- A `Calculation` block type: a user- or AI-defined metric/formula over catalog fields,
  relations, and other blocks (including the domain blocks from 2.1–2.4) — concretely
  designed in this item against dish cost (2.4) as the first real example, not speculated
  about in the abstract (rule 5 applies here too: one definition, displayable)
- Editing an official Feature forks the editor's own copy (rule 10); the fork relationship
  itself is visible, not implicit

**Acceptance:** "dish cost" (2.4) is registered as a named Feature built from the
Calculation block type wrapping the cost-aggregation domain block; it can be toggled off
and back on, its formula is readable back out of the catalog (not just known from reading
source code), and editing it for one tenant does not affect another tenant's copy.

---

## 2.6 — Data block v1 · `done`

Register Stage 1's graph layer (1.6) as one of the five general block types, so it's
usable in a `Feature` composition (2.5) like any other block instead of being a special
case left over from Stage 1.

- Catalog registration so a graph-layer entity type can be referenced as a Data block
  instance from a Feature
- No new storage or query mechanism — this wraps 1.6, it does not duplicate it (rule 10:
  if this needs new code beyond registration, that's a sign 1.6 was missing something,
  not a reason to build a second Data layer)

**Acceptance:** a Feature (2.5) can declare a dependency on a Data block instance backed
by an existing graph-layer entity type (e.g. 设备 from 1.6's acceptance case) and that
dependency is visible in the Feature's stored composition.

---

## 2.7 — View block v1 · `done`

A named, stored projection over entities and calculation outputs — table only, no charts
yet (`plan/plan.md` puts 图表与看板 in Stage 5 as a feature pack built on this).

- A View is catalog-registered data: which fields/calculations, from which entity types,
  with what filter/sort — not a hardcoded query
- Executing a View returns rows through the same no-raw-SQL path as 1.8's generated tools
  (rule 4)

**Acceptance:** define a View over dishes joined with their 2.4 cost, execute it, and get
back rows with no hand-written SQL anywhere in the call path.

---

## 2.8 — Trigger block v1 · `done`

Conditional alerts and scheduled jobs. The first item that needs a background job runner
— pg-boss is already in the stack table for exactly this, unused until now; confirm and
justify it in this PR rather than assuming it's still the right call unexamined.

- A Trigger is catalog data: a condition (reads through calculation/view blocks) or a
  schedule, plus what it fires (initially: nothing more than recording that it fired —
  2.9/Output wiring is its own item, don't pull it in here)
- Scheduled triggers run via pg-boss against the same Postgres instance (no second
  datastore, per the stack rules)

**Acceptance:** a scheduled Trigger fires at its configured time without a human kicking
it off, and a condition-based Trigger (e.g. 牛腩's cost crossing a threshold) correctly
fires once the underlying value crosses it and does not re-fire on every check while it
stays crossed.

---

## 2.9 — Output block v1 · `done`

Generate a document or message from computed values. Stops at generation — sending to a
channel, a person, or a delivery platform is Stage 6 (rule 12 also lives there: no
platform credentials here regardless).

- A stored template that renders fields/calculation outputs into text (e.g. a purchase
  order line, a daily summary line)
- Rendering is deterministic and testable — given the same inputs, the same output

**Acceptance:** rendering a 招牌江西炒年糕 purchase-order-line Output against its current
cost (2.4) produces the expected text, byte for byte, from a unit test with fixed inputs.

---

# Stage 3: Low-Friction Ingestion

> Scoped 2026-12-25 against `plan/plan.md` §二 ("录入是生死线") and §四's Stage 3 row:
> 批量导入（Excel / CSV / 平台报表）、拍照与发票 AI 抽取、实体归一、低置信度进待确认队列；
> 目标：粉面王全部数据录入完毕。
>
> **Who does the extraction, before Stage 7:** per `plan/plan.md`'s own design, stages 1–6
> run with the *developer's own AI* standing in for Void's not-yet-built internal AI,
> talking to the app only through the generated tools (1.8). "拍照与发票 AI 抽取" is no
> exception — Void does not need its own OCR/vision model yet. A separate AI session (the
> user's own) looks at a photo, a report, a spreadsheet, extracts the structured values,
> and writes them in through the same tool surface. That means CSV import and photo/invoice
> extraction are the *same* engineering problem from this codebase's side — "accept a batch
> of rows, attributed to one raw file's provenance" — not two separate pipelines. Keep it
> that way; don't build a CSV-specific path and a photo-specific path side by side.
>
> **Found while scoping, not a new decision:** the generated `create_raw_file` /
> `create_provenance` tools are currently broken for exactly this use — neither entity type
> is in `writer/registry.ts`'s `writeRegistry`, so calling them routes into the generic
> graph-layer path (`tools/execute.ts`'s `executeGraphTool`) instead of the real
> `raw_files`/`provenance` tables and the `Provenance` service's bytea/insert-only handling.
> An external AI calling the obvious tool today silently does the wrong thing. 3.1 fixes
> this before anything else in this stage is built on top of it.

**Stage 3 is finished when:** an external AI (the user's own, pre-Stage-7), given NoodleFan's
real invoices, platform reports, spreadsheets and ingredient lists, can get all of it into
Void through the generated tools — batched, with correct provenance, with low-confidence
values landing in `pending` rather than silently written — with no SQL and no new code
needed per import.

**Stage 3 is explicitly NOT:** Void's own OCR/vision/speech model (that's the AI session
doing the reading, not this codebase), live delivery-platform scraping or login (rule 12 —
official report exports only, and even that is Stage 6's concern, not this one), dashboards
or alerts on the imported data (Stages 4–5), or a file-upload UI (a human still needs *some*
client to call the tools with — out of scope here, same as every prior stage).

**Open going in, flagged rather than guessed at:**
- **1.7 (vector index) was blocked** on picking an external embedding provider/API key —
  resolved 2026-12-25, user picked OpenAI (see 1.7's own entry). 3.3 still needs 1.7
  actually *built*, not just unblocked, before it can start. 3.1/3.2/3.4 don't depend on
  it either way and can proceed regardless.
- **How raw binary content (a photo's actual bytes) travels over the JSON tool interface**
  isn't decided — `raw_files.content` is deliberately not a catalog field yet (so it never
  shows up in a generated tool's JSON schema or a `search_raw_file` result), and nothing
  coerces a JSON string into the `bytea` column's `Buffer` the way `coerceDateFields`
  already does for dates. Resolve concretely in 3.1 rather than deciding here in the
  abstract.
- **The existing Unsorted note "decide deployment target for production (needed before
  Stage 3)"** doesn't block 3.1–3.4's code (dev/test Postgres, same as every prior stage),
  but matters for 3.5: "粉面王全部数据录入完毕" into a dev database is not the same claim as
  into whatever NoodleFan's staff will actually use day to day. Flagging rather than
  deciding whether 3.5 needs that answered first.

---

## 3.1 — Wire `raw_file`/`provenance` into the Writer, and decide how binary content travels · `done`

Fixes the gap found while scoping this stage (see above): `create_raw_file` and
`create_provenance` currently route into the graph layer instead of their real tables.
Nothing later in this stage can attribute an ingested value to its source file correctly
until this is fixed.

- Register `raw_file` and `provenance` in `writer/registry.ts`'s `writeRegistry` (or give
  them an explicit, equally-correct dispatch in `tools/execute.ts` if a straight `writeRegistry`
  entry doesn't fit their insert-only/bytea shape — decide and justify in the PR)
- Decide and implement how a photo's actual bytes arrive over the JSON `/tools/:name`
  interface (base64 in a field, coerced to a `Buffer` the way `coerceDateFields` coerces
  dates — or a separate binary upload route, if JSON base64 proves to be the wrong call for
  real photo sizes; say which and why in the PR)
- `raw_file`/`provenance` creation stays auto-approved (rule 8 doesn't need a human to
  confirm that *evidence was stored* — only what gets written to core tables from it)

**Acceptance:** calling the generated `create_raw_file` tool over HTTP with real (photo-
sized) binary content, then `create_provenance` referencing it, then `create_quote` with
that `provenance_id`, round-trips correctly — the stored bytes match, and the quote's
provenance traces back to the exact raw file, with no hand-written SQL anywhere in the
call path.

---

## 3.2 — Batch ingestion: many rows in one call, attributed to one raw file · `done`

The actual low-friction mechanism — covers both CSV/spreadsheet import and photo/invoice AI
extraction, because from this codebase's side they're the same shape: a batch of rows for
one entity type, plus which raw file (if any) they came from. One new tool, not one new tool
per source format.

- A single generic tool (not generated per entity type, the way create/read/update/search
  are) that accepts `{ entity_type_key, raw_file_id?, rows: [...] }` and proposes each row
  through `Writer.propose`, same as a single `create_<entity_type>` call would
- Returns a per-row result list (created / pending / error) — a batch import must not fail
  all-or-nothing, and must not silently drop a row that errored
- Each created/pending row's provenance references `raw_file_id` when given (ties into 3.1)

**Acceptance:** importing 50+ ingredient rows in one call produces 50+ change records (each
respecting its own catalog risk tier), a clear per-row result, and one bad row among the 50
doesn't lose the other 49.

---

## 3.3 — Entity resolution for ingestion · `done`

So an extracted name ("牛腩", "beef brisket", or a supplier's product code) resolves to the
existing ingredient it means, instead of creating a duplicate every time a human or an AI
enters it slightly differently.

**Unblocked (2026-12-25):** 1.7 is `done` — `resolveEntity`/`indexEntity` exist
(`src/vector/service.ts`) and are ready to call. 3.3 can start.

- Given a free-text name, return candidate existing rows with confidence scores (reuses
  1.7's resolution call)
- Low-confidence candidates never auto-merge and never auto-create — they come back to the
  caller (human or AI) as a decision to make, before any write happens
- A resolved merge keeps both original strings (1.7's own acceptance criterion) and is
  reversible

**Acceptance:** feeding in "beef brisket" against a tenant that already has an ingredient
named "牛腩" returns it as a high-confidence candidate rather than creating a second
ingredient; an unrelated new name returns no high-confidence candidate and is left for the
caller to create explicitly.

---

## 3.4 — Confidence-tiered pending: an ingestion write can escalate beyond its catalog risk tier · `done`

Today a write's risk tier (rule 8) is purely the catalog's static per-field/per-entity
setting — it has no notion of "how sure was whoever/whatever produced this value." An OCR'd
price the extracting AI itself flags as uncertain should wait for confirmation even for a
field the catalog marks `auto`, without changing that field's tier for every *other*,
confidently-entered write.

- `Writer.propose` accepts an optional per-call signal (e.g. a confidence note or an
  explicit "treat as low-confidence") that can only ever push a write *toward* `confirm`,
  never relax a field that's already `confirm` down to `auto`
- Surfaced in the change record so a human reviewing `pending` sees *why* this one is
  waiting — "field risk tier" vs. "caller-flagged low confidence" are different reasons

**Acceptance:** two calls creating the same kind of row, one flagged low-confidence and one
not, land as `pending` and `approved` respectively, even though the entity type's own
`createRiskTier` is `auto`.

---

## 3.5 — Acceptance: NoodleFan's real data, fully entered · `todo`

Not new code (beyond whatever 3.1–3.4 turn out to miss) — the end-to-end validation this
whole stage exists for, mirroring how Stage 2 ended by composing a real Feature rather than
just shipping blocks nobody had used together.

- Using only the tools built in 3.1–3.4, enter NoodleFan's actual ingredients, suppliers,
  quotes, recipes, dishes, channels, orders and expenses — replacing the illustrative
  `seed-noodlefan.ts` fixture tenant with the real thing (or a real second tenant, if keeping
  the fixture around for tests is worth more than reusing its id)
- Any friction hit along the way that isn't just "I should've typed that differently" is a
  real gap — log it to Unsorted or spin up a new item; don't quietly work around it

**Acceptance:** `plan/plan.md`'s own bar — 粉面王全部数据录入完毕 — actually met, through the
generated tools, with no SQL written by hand and no step that only this codebase's author
could perform.

**Blocked on real data, not on code (2026-12-25):** 3.1–3.4 are all `done`, and their own
tests already walk the full mechanism this item needs — `create_raw_file` → `batch_create`
(with per-row provenance and confidence signals) → `resolve_entity` → a confirm-tier write
landing in `pending` → `create_quote` referencing the resulting `provenance_id` — entirely
through the generated tool interface, no hand-written SQL anywhere in that chain. What's
missing isn't a tool or a mechanism; it's NoodleFan's actual ingredients, suppliers, quotes,
recipes, dishes, channels, orders and expenses, which this coding session has no access to
and must not invent. Per `plan/plan.md` §三(confirmed earlier in this project's own
history): through Stage 6, the AI layer feeding real data into the app is a separate Claude
session the restaurant's owner drives themselves, calling `GET /tools`/`POST /tools/:name`
— not this repo-editing session. Fabricating plausible-looking "real" NoodleFan data here
to mark this item `done` would violate rule 9 (every value must trace to a real invoice,
report, or person) and defeat the actual point of the acceptance bar. Left `todo` until the
user (or their own external AI session) actually performs that data entry against a running
instance of this app.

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
- The graph layer (1.6, `src/graph/service.ts`) writes directly — `createNode`/`updateNode`
  never go through the Writer, so AI-created entities/relations currently skip rule 8's
  pending/risk-tier step and rule 9's undo history entirely. Found while scoping item 2.5
  (which deliberately does route Features through the Writer instead of copying this gap).
  Not fixed here: changing it is a real design decision (does every graph write need
  confirmation, or only some labels/properties?), not a one-line fix bundled into an
  unrelated item.
- `src/db/seed-noodlefan.ts`'s `wipeTenant` still doesn't delete `catalog_unit_conversions`
  or `catalog_yield_ratios` rows (added in 2.1/2.3) or `graph_nodes`/`graph_edges` rows
  (added in 1.6) for the seed tenant — only `features` got added to it, when 2.5 touched
  this function for its own table. Re-running the seed script can leave stale rows behind
  in those three under the fixed `NOODLEFAN_TENANT_ID`. Low urgency (nothing depends on a
  from-scratch reseed yet) but worth a single follow-up pass across all three.
- `npm audit` (checked while vetting pg-boss for item 2.8) shows 3 pre-existing
  high/moderate findings unrelated to that change: `drizzle-orm` (SQL injection via
  identifier escaping, high — fixed in 0.45.2+), `zod` (memory exhaustion on oversized
  constrained collections, high — fixed in 4.6.6+), `@hono/node-server` (`serveStatic`
  path-decoding bypass, moderate). All three fixes are breaking-change version bumps
  (`npm audit fix --force`); not bundled into an unrelated item's PR.
- `provenance_id` only exists on `quotes` (item 1.4's first wiring) — none of the other
  seven core tables (`ingredients`, `suppliers`, `recipes`, `dishes`, `channels`, `orders`,
  `expenses`) have it. Found while scoping 3.5: entering NoodleFan's real data through
  3.1–3.4's tools means every ingredient/supplier/recipe/dish/channel/order/expense row
  created that way has no way to record which raw file or manual entry it came from —
  rule 9 ("every value carries provenance") only actually holds for quotes today. Not a
  one-line fix bundled into 3.5: it's a column + catalog field per table (7 migrations,
  forward-compatible), each needing its own decision about whether it's required or
  nullable-for-now, same shape as `quotes.provenance_id`'s own rollout (item 1.4).
- `src/db/seed-noodlefan.ts`'s quote sheet only prices 5 of 招牌江西炒年糕's 6 raw ingredients
  (牛腩/五花肉/年糕/白萝卜/酱油 are quoted; 水/冰糖/盐/白醋 — all four of 江西腌萝卜's other
  lines — are not). Calling 2.4's cost block against the real seeded tenant's
  招牌江西炒年糕 recipe currently throws `CostAggregationError` for whichever of those four it
  reaches first. Found while building item 2.9's Output test (which uses its own
  independent, fully-quoted fixture instead, like every cost-related test already does, so
  this didn't block that item). Not fixed here: picking real-looking prices for
  water/rock sugar/salt/vinegar is a data decision, not a code change.
