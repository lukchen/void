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
needed per import; and the owner can log in, manage businesses and stores, see the state of
the data live, correct it, and approve what is waiting (3.6–3.17).

**Stage 3 is explicitly NOT:** Void's own OCR/vision/speech model (that's the AI session
doing the reading, not this codebase), live delivery-platform scraping or login (rule 12 —
official report exports only, and even that is Stage 6's concern, not this one), or margins,
forecasts, alerts and configurable charts on the imported data (Stages 4–5). *Changed
2026-12-25:* a basic UI, including file upload and an overview page, is now **in** scope —
see 3.6–3.17.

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
  but matters for the owner's data entry (end of Stage 3): "粉面王全部数据录入完毕" into a dev database is not the same claim as
  into whatever NoodleFan's staff will actually use day to day. Flagging rather than
  deciding whether that needs answering first.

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

## Basic UI and multi-store — read before 3.6–3.17

> Added 2026-12-25 at the user's request; see `plan/history.md`. **Void is
> the data core; the AI is the user's own.** Until the built-in AI ships (Stage 7), the default
> way in is: the user hands their own AI invoices, recipes and reports, and that AI writes
> through the AI support Void provides (tools, 3.17). Claude is the first such AI, not the only
> one: nothing may depend on which AI is calling.
> The UI is where the owner **sees, checks, corrects and approves** what went in. It is not
> the main way of entering data, so do not build bulk manual entry. There is no item 3.5; see
> the end of Stage 3.

**Vocabulary (one meaning each, used everywhere):**

- **User** — a person who logs in. Can belong to several businesses.
- **Business (商户)** — the tenant. `tenant_id` *is* the business id. Owns the shared data:
  ingredients, suppliers, quotes, recipes, dishes, channels.
- **Store (门店)** — a physical or virtual location inside one business. Orders and expenses
  happen at a store; a dish's selling price can differ by store and channel.

An owner with three locations of one brand has one business with three stores. An owner with
two unrelated brands has two businesses. Data is never shared across businesses.

**Rules for every UI item:**

- Every write from the UI goes through the Writer, exactly like an AI write (rules 8, 9).
  A person editing a confirm-tier field sees a confirmation step showing old → new; their
  confirmation is the approval, recorded with their user id. No second write path.
- Money and weight stay strings end to end; format for display only, never compute in the
  browser (rule 1). Any derived number comes from a block (rules 5, 10).
- Missing data is shown as missing, with what is missing. Never as `0`.
- Chinese and English from day one, switchable, no user-visible string hardcoded (rule 11).
- Usable on a phone at 375 px wide as well as on a desktop.
- Every page has loading, empty and error states. An empty state says what to do next.
- No full UI component suite (see Stack in `CLAUDE.md`). Justify any new dependency in the PR.

---

## 3.6 — Businesses, stores and users: model and initialisation · `done`

Today a tenant is only an id in a header, and only the seed script and tests ever register
the catalog for one. A new tenant therefore has no entity types and cannot store anything.

- Tables: `businesses` (id = `tenant_id`; name, default language, currency, timezone),
  `stores` (`tenant_id`, name, address, timezone, `active`), `users`, and `memberships`
  (user ↔ business, with a `role`: `owner` or `staff`)
- `store_id` on `orders` and `expenses`, forward-compatible: nullable column and backfill to
  a default store now; tightening to required is a separate later release
- `store` registered in the catalog and the Writer registry like the other core tables
- One `initialiseBusiness` function that creates the business, its first store and owner, and
  registers every catalog entity type, in one transaction. The seed script uses it too, so
  the two can never drift
- `npm run business:create` wraps it for the command line and prints the new business id
- Stores are deactivated, never deleted: old orders still point at them

**Acceptance:** on an empty database, one command creates 粉面王 with one store, and
`GET /tools` for it lists the same generated tools as the seed tenant. Running `npm run seed`
afterwards leaves 粉面王's data untouched. A second store can be added, and an order recorded
at each is distinguishable. A user who belongs to two businesses reads neither's data through
the other.

---

## 3.7 — Order lines and per-channel prices · `done`

`orders` holds only a channel and a time, so "what did we sell on each platform" cannot be
answered. `dishes.price` is one number, so different prices per platform cannot be stored.

- `order_lines`: order, dish, quantity, unit price charged, line total — as sold, frozen
  (rule 6). Unmatched platform items keep their original text and an empty dish reference
  rather than being dropped or guessed
- On `orders`: the platform's own order id, unique per store and channel, so re-importing a
  report cannot double-count; plus subtotal, tax, tip, discount, platform fees and net
  payout, each nullable because not every report has them
- `dish_prices`: dish + channel, optional store, price, effective date. Lookup order: store
  and channel → channel → `dishes.price`. Changing one is confirm-tier (rule 8)
- Catalog entries and Writer registration for both tables
- Modifiers (spice level, add-ons) are **not** modelled here: keep the original modifier text
  on the order line and log the modelling question to Unsorted

**Acceptance:** one dish has different prices for pickup and Uber Eats. An order with two
lines is recorded with the prices actually charged; changing the menu price afterwards does
not alter it. Importing the same platform order twice yields one order. No floats anywhere.

---

## 3.8 — Provenance on every core table · `done`

Promoted from Unsorted. `provenance_id` exists only on `quotes`, so rule 9 currently holds
for quotes alone — and it cannot be reconstructed after real data has been entered.

- Add `provenance_id` (nullable for now) plus its catalog field to `ingredients`,
  `suppliers`, `recipes`, `recipe_lines`, `dishes`, `channels`, `orders`, `expenses`, and the
  tables added in 3.6–3.7 that hold business values
- `batch_create` attributes rows automatically once the field exists; verify that per table
- Values typed by a person get `manual` provenance: who and when

**Acceptance:** a batch of ingredients and a batch of orders, each created from a raw file,
all resolve back to that file and row. A hand-typed supplier resolves to the person and time.

---

## 3.9 — Login and access control · `done`

Today anyone who can reach the port and knows a tenant id can read and write everything.

- Email and password login with a server-side session in an `HttpOnly`, `SameSite` cookie;
  passwords hashed with a standard slow hash; login attempts rate-limited
- The business comes from the session and a membership check, never from a client-supplied
  header alone
- AI access uses a per-business API token: created and revoked by an owner, shown once,
  stored hashed. `x-tenant-id` without a valid token stops working
- The token goes in an `Authorization` header. When both a token and a session cookie are
  present the token wins, so an AI working from the owner's logged-in browser is still
  recorded, and restricted, as the AI
- **An API token can never approve, reject or undo.** Only a logged-in person can (rule 8)
- Roles: `staff` can view and propose; only `owner` can approve confirm-tier changes and
  manage stores, members and tokens
- The server listens on `127.0.0.1` by default; other interfaces are an explicit setting
- No public sign-up and no password-reset email in v1; the first owner comes from 3.6's
  command, which also resets a password

**Acceptance:** without a session or token every data endpoint returns 401. A user of business
A gets no data from business B even when sending B's id. A token can propose a price change
but gets 403 trying to approve it, even when the owner's session cookie is sent too. A revoked token stops working at once.

---

## 3.17 — AI access: connect the user's own AI · `done`

Placed here on purpose: right after login and tokens (3.9), before the UI. The tools exist
over plain HTTP, but a typical AI app cannot be pointed at a custom HTTP API. MCP is how such
apps attach outside tools. `plan/history.md` (2026-12-24) deferred it until an external client
needed to connect; that is now the default way data gets in.

- An MCP adapter over the existing tool definitions and executor. **A thin layer, not a second
  implementation**: every tool, risk tier and error is identical over HTTP and MCP
- Connects from an AI desktop app on the same computer as Void. Web-hosted AIs cannot reach
  `localhost`; supporting them waits for a production deployment. State this in the docs
- Authenticated with a 3.9 token, so the business is fixed by the token and never chosen by
  the AI
- **A guide the AI can read on connecting**, generated from the catalog where possible: what
  the entities are, the order to enter them (suppliers and ingredients → quotes → recipes →
  dishes), search and `resolve_entity` before creating, store the source file first, flag
  uncertain values as low-confidence, never invent a missing value, ask the user instead
- Tools the AI needs to work on its own: what is still missing or incomplete, and what
  happened to the changes it proposed (pending, approved, rejected)
- Errors say what was wrong and what would be accepted, so the AI can fix its own call
- Creating the same record twice after a timeout must be safe: accept an idempotency key
- Setup steps in `app/README.md`, in Chinese and English

**Acceptance:** following only the README, Claude Desktop connects to a local Void. Given one
invoice photo and one recipe, and no explanation of Void beyond what it reads from the
connection itself, it stores the source, enters the supplier, ingredients, quotes, recipe and
dish, flags an unreadable price as low-confidence, and reports what is pending. It cannot
approve anything. A second, scripted MCP client completes the same calls.

---

## 3.10 — Web app shell · `done`

- React + Vite + TanStack Query under `app/web/`, served by the same Hono process in
  production and started by the same `npm run dev`
- Login page; navigation for Overview, Pending, Data, Import and Settings
- Business and store switcher, always visible. "All stores" is a choice. The selection lives
  in the URL, so a reload or a shared link shows the same thing
- Language switch (中文 / English), remembered per user
- API types derived from the existing Zod schemas (rule 2)
- CI builds the web app and typechecks it

**Acceptance:** from a fresh clone, `npm install && npm run dev` gives a working login page.
Switching business, store and language works on desktop and at 375 px, and survives a reload.

---

## 3.11 — Business, store and member management · `done`

- Create and edit a business: name, currency, timezone, default language
- Add, edit and deactivate stores
- Add and remove members and set their role; the last owner cannot be removed
- A "Connect your AI" page: create and revoke tokens (3.9), copyable setup steps (3.17), and
  when each AI last connected
- A first-run checklist for a new business: store → suppliers and ingredients → quotes →
  recipes → dishes and prices, each linking to its page and ticking itself off from real data

**Acceptance:** an owner creates a second business and a second store entirely in the UI,
switches between them, and sees no data crossing over. A `staff` user cannot open these pages
or call their endpoints.

---

## 3.12 — Live updates · `done`

Whoever makes a change — the AI, another person, a trigger — open pages reflect it by
themselves.

- Postgres `LISTEN/NOTIFY` → one listener in the server → Server-Sent Events to the browser.
  No Redis, no extra service
- Notify inside the same transaction as the write, so nothing is announced that did not
  commit. The payload carries ids only, never business values
- Cover writes that bypass the Writer today (the graph layer; see Unsorted) as well
- The browser refetches affected queries rather than patching its own copy
- Events are filtered by business on the server
- On disconnect: reconnect automatically, refetch everything on reconnect, and show a small
  "not live" indicator meanwhile. A batch of hundreds of rows must not cause hundreds of
  refetches

**Acceptance:** with two browsers open, an ingredient created through the tool API appears in
both within 2 seconds without a reload. Restarting the server shows the indicator, then
recovers with nothing missed. A user of another business receives no event.

---

## 3.13 — Pending queue, history and undo · `done`

The Writer can approve, reject and undo, but nothing exposes it, so a pending change can never
take effect today.

- Endpoints and a page listing pending changes, newest first, with a count in the navigation
- Each entry shows, in plain words: what changes, old → new, who or what proposed it, when,
  why it is waiting (`risk_reasons`), and a link to its source file and row
- Approve and reject one at a time, or several selected together. Price, allergen and
  outbound changes are always confirmed individually
- History per record and overall, with undo
- **Fix in the Writer first, with tests:** applying a change and marking it approved must be
  one transaction with the change record locked, so a double click or two people cannot apply
  it twice. If the row has changed since the proposal, or since the change being undone, show
  the conflict instead of silently overwriting the newer value

**Acceptance:** an AI price change appears in the queue live, does not affect any read until
approved, then does. Two simultaneous approvals apply once. Undo restores the old value, and
history shows both events. Undoing an old change after a newer one reports a conflict.

---

## 3.14 — Browse and edit data · `done`

- List pages for ingredients, suppliers, quotes, recipes, dishes and prices, channels, orders
  and expenses: search, filter, sort, pagination
- Lists and forms are generated from the catalog, so a newly registered entity type gets a
  usable page with no code change (rules 3, 10). Three need purpose-made layouts on top:
  - **Ingredient**: its quotes by supplier, the preferred one marked, price history
  - **Recipe**: lines and sub-recipes, yield, and a scale-to-quantity control using 2.3
  - **Dish**: recipe, price per channel, and current cost broken down line by line (2.4)
- Every value links to its source; every record links to its history (3.13)
- A dish whose cost cannot be computed says which ingredient has no quote. Note
  `executeView` currently fails the *whole* list when one row's calculation throws — it must
  report per row instead
- Simple create and edit forms, for correcting what the AI entered and adding the odd record.
  Bulk entry is the AI's job, not this page's
- `search_*` tools only match exact values and stop at 100 rows with no indication. The list
  endpoint needs partial matching in both languages and real pagination

**Acceptance:** after an AI has entered a dish with its recipe and quotes through the tools,
the owner finds it here, sees its cost line by line, corrects a wrong quantity, and sees the
cost change. One dish with a missing quote does not hide the others.
An entity type registered at runtime can be listed and edited.

---

## 3.15 — Overview page · `done`

The first page after login. It answers "is my data complete, and is anything waiting for me?"

- **Needs attention:** pending changes, dishes whose cost cannot be computed, ingredients
  with no preferred quote, unmatched order lines, imports with failed rows. Each links to the
  exact list
- **Data summary:** number of ingredients, suppliers, recipes, dishes and orders, and when
  each was last updated
- **Sales:** orders, items sold and gross sales by channel and by store, for today, the last
  7 days, the last 30 days or a custom range, in the store's timezone. Built as a new
  calculation block, not a query inside the page (rule 10)
- **Recent activity:** the latest changes by people, the AI and triggers
- **System status:** database, job worker, live connection, last successful import
- For one store or all stores. Live through 3.12

Not here: margins, profit, forecasts, alerts, configurable charts. Those stay in Stages 4–5.

**Acceptance:** totals match a hand calculation on a fixture with two stores, two channels and
an order just after midnight. "All stores" equals the sum of the stores. Creating an order
through the API updates the page within 2 seconds. A new business sees 3.11's checklist, not a
page of zeros.

---

## 3.16 — Import page · `done`

Void does not read files itself in this stage; the user's own AI does, whatever the
format (see the top of Stage 3). Files arrive either from this page or from that session via
`create_raw_file`. This page makes the process visible. Do not build a separate CSV or Excel
importer here.

- Upload a photo, PDF, Excel or CSV into `raw_files`, with type and size limits; also from a
  phone camera
- A list of files with status: waiting to be read, partly entered, done, has errors; and how
  many rows came from each, how many are pending and how many failed
- Open a file to see the original next to the records created from it
- `batch_create` returns failures only in its response today. Persist an import run with its
  per-row errors, so they can be seen and retried later
- A tool for the AI to list files waiting to be read and fetch their content
- Uploading the same file twice is detected and warned about

**Acceptance:** upload an invoice photo; the AI finds it through the tools and enters its
lines; the page moves live from "waiting" to "done" with the right counts. A row that failed
is listed with its reason. The original opens beside its records.

---

## Make it usable by a person — read before 3.18–3.22

> Added 2026-12-26 after the owner tried to start using the app and could not without a
> terminal, a token and a hand-edited config file. **The owner must be able to do everything
> through the UI.** Requiring a command, a copied id or a config edit in normal use is a bug.
>
> **Simple and easy to use comes first (owner, 2026-12-26).** When a choice is between more
> capable and easier, pick easier:
> - No accounts, passwords or tokens in local mode (3.18, 3.19)
> - Never ask for something that has a sensible default; let it be changed later in Settings
> - One obvious next step on every page, in plain words. No ids, field keys or internal terms
> - Follow the browser's language, so a Chinese browser opens in Chinese
> - Advanced things (members, roles, tokens) stay out of sight until local mode is off

---

## 3.18 — Start and set up entirely in the UI · `done`

- A file in the repo root the owner can double-click on Windows (`Start Void.cmd`): installs
  dependencies if needed, starts the database and app, and opens the browser at the right
  address. Running it again while the app is up just opens the browser. If it fails, the
  window stays open and says in Chinese and English what to do
- **No login in local mode.** Changed 2026-12-26 at the owner's request; earlier wording
  asked for email and password. Local mode means `HOST` is loopback and the database is on this
  machine. The app opens straight in: no login page, sign-up, password or sign-out button
- Local mode acts as one built-in local owner, created automatically, so approvals and history
  still record a person. If exactly one real owner already exists, act as that one
- Keep 3.9's login code. It switches on by itself whenever the app is not in local mode, and
  never the other way round: `HOST` beyond loopback always requires login
- Without a login, any website open in the browser could call the local app. In local mode
  reject requests whose `Host` is not localhost/127.0.0.1 or whose `Origin` is a different site
- A request carrying an AI token, and the local MCP connection (3.19), are still the AI: neither
  is ever treated as the local owner
- **First run asks one question:** the restaurant's name. First store defaults to 主店 / Main
  store, timezone to the browser's, currency to USD; all editable later in Settings. Two
  submissions at once must not create two businesses
- An existing seed-only database must not block setup: offer "create my own business" there too
- After setup, land on 3.11's checklist. `business:create` stays for scripts, not for owners

**Acceptance:** on a Windows machine with an empty database, a person double-clicks one file,
types the restaurant's name and is looking at its overview. At no point do they see a login,
email, password, id or terminal prompt. Restarting the computer and double-clicking again goes
straight to the overview. A request with a foreign `Origin` is refused. With `HOST` set beyond
loopback, the login page appears and unauthenticated requests get 401.

---

## 3.19 — Connect a local AI without a token · `done`

Decided by the owner 2026-12-26: tokens get in the way during development. Supersedes the
token requirement of 3.9 and 3.17 **for the local MCP connection only**.

- `src/mcp/stdio.ts` works without `VOID_API_TOKEN` while the app is in local mode: `HOST` is
  loopback and the database is on this machine. Otherwise a token is still required, and it
  refuses to start without one
- With one real business, use it. With several, use the one chosen in Settings; show which one
  the AI is connected to. The seed demo business is never chosen automatically
- Writes are recorded as coming from the local AI, and **it still can never approve, reject or
  undo** (rule 8). Skipping the token must not weaken that
- **A "Connect Claude Desktop" button** in Settings replaces copying JSON. It adds only the
  `void` entry to Claude Desktop's config, keeps everything already there, makes a backup, and
  changes nothing if the existing file cannot be parsed. Then it says to restart Claude, and
  shows "connected" once the AI has called in. A remove button undoes it
- The written entry must not depend on the working directory. Found by testing 2026-12-26: the
  current snippet fails because `.env`, and so `DATABASE_URL`, is loaded from the working
  directory; and `npm run mcp` prints non-protocol text to stdout. Launch `node` with absolute
  paths to `tsx` and `stdio.ts`, and load `app/.env` relative to the source file
- Move token creation under "Advanced". Correct the README

**Acceptance:** on Windows, click the button, restart Claude Desktop, and it lists Void's
tools: no token, no file editing, and other MCP servers in the config still work. The AI
creates an ingredient, and an attempt to approve its own price change is refused. With `HOST`
set to a non-loopback address, connecting without a token fails.

---

## 3.20 — Unit conversions and yield loss: usable by people and AI · `done`

`registerUnitConversion` and `registerYieldRatio` are called by nothing but tests, so no real
business can have either. Confirmed 2026-12-26: a recipe in g with a quote in lb returns "no
conversion path"; adding lb → g by hand gave the hand-calculated cost.

- Every business gets the standard conversions (g, kg, lb, oz; ml, l, fl oz, cup, qt, gal;
  each, dozen) on creation. Existing businesses are backfilled by migration. Exact factors, as
  strings (rule 1)
- Ingredient-specific conversions (1 case = 30 lb, 1 ml of oil = 0.92 g) and yield ratios
  become readable and writable through generated tools and on the ingredient page. They go
  through the Writer with provenance: creating is auto, changing an existing one is confirm
- Ask for yield in plain words: "10 lb bought → 8 lb usable", and show the resulting ratio
- When a cost cannot be computed, say exactly what is missing and link to where to add it
- The AI guide (3.17) explains when to add each

**Acceptance:** in a new business, a recipe using 80 g of an ingredient quoted at $3.00/lb
costs the hand-calculated amount with no setup. With an 80% yield the cost rises accordingly.
An ingredient quoted per case shows what is missing, and computes once the case size is added,
by hand or by the AI.

---

## 3.21 — Hand photos and files to the AI · `done`

- `list_files_to_import` exists but appears in neither `GET /tools` nor the MCP tool list, so
  no AI can discover it. Keep one shared list of fixed tools for both surfaces
- Over MCP, reading an uploaded image returns an MCP **image** the AI can look at, scaled down
  if needed, not a base64 string. PDFs and spreadsheets come back in a form an AI can read
- `search_raw_file` and list results never include file content, only details
- Import page: drop several files at once. The page tells the owner what to say to their AI
  next, in one copyable sentence

**Acceptance:** the owner drops a phone photo of an invoice (over 3 MB) on the Import page and
says "read the new file in Void" to Claude Desktop. It finds the file, sees the picture, and
enters the lines, all traceable to that photo.

---

## 3.22 — Errors an AI and a person can act on · `done`

Seen 2026-12-26 over MCP: `"source" is not a column of this entity type`, `value.map is not a
function` (allergens sent as text, which is what the tool schema asks for), and raw database
constraint names.

- Validate input against the catalog before writing. Name the field, what was wrong and what is
  accepted; for an unknown field, list the valid ones
- Add an array field type, so `allergens` is described and accepted as a list
- Translate constraint failures: "this order was already imported", "a recipe line needs either
  an ingredient or a sub-recipe"
- Expected mistakes are tool errors, never internal errors, over both HTTP and MCP

**Acceptance:** each case above returns a message that names the fix, tested over both
surfaces. No constraint name or JavaScript error text reaches the caller.

---

## 3.23 — Overview page: always show what to do next while onboarding · `done`

The first-run checklist (3.11/3.15) only appears while every one of its five checks is still
zero; the moment any single one has a row, it disappears for good in favour of the full
dashboard — a store with a store and one supplier, but nothing else yet, sees a dashboard of
mostly zeros with no indication of what to do next.

- Keep showing the checklist (or an equivalent "what's next" prompt) throughout onboarding, not
  only at the all-zero starting point — until every step has at least one row
- Call out which step is next, not just list all five with no emphasis

**Acceptance:** a brand-new business sees the checklist. After adding a store and a supplier
(but nothing else), it still sees next-step guidance, not the zeroed-out dashboard. Once every
step has data, the dashboard replaces it.

---

## 3.24 — Data page: common types by default, the rest under "Advanced" · `done`

The data page's type picker lists every registered entity type flatly — including catalog
plumbing (`feature`, `view`, `trigger`, `output`, `entity_alias`, `unit_conversion`,
`yield_ratio`), system bookkeeping (`raw_file`, `provenance`), and child rows normally browsed
through their parent (`recipe_line`, `dish_price`, `order_line`). An owner has to scan past all
of it to find `ingredient` or `dish`.

- Split the picker: the types an owner actually browses day to day, shown directly; everything
  else collapsed under an "Advanced" disclosure
- A new entity type (registered at runtime, with no frontend change) defaults to the visible
  list unless it matches the known-internal set — adding one must still need no code change

**Acceptance:** the data page's default view shows only owner-facing types (store, supplier,
ingredient, quote, recipe, dish, channel, order, expense, employee, equipment, prep_task).
Opening "Advanced" reveals the rest. A record under a hidden type is still directly reachable
(e.g. from the Overview page's links into `order_line`).

---

## 3.25 — Local mode hides members and permissions · `done`

Local mode (3.18/3.19) resolves every request to the one local owner regardless of session —
there is no real multi-user access control to configure. The Settings page still shows the
Members section (invite by email/password, assign roles), which does nothing in local mode and
implies a login system that was deliberately removed.

- Hide the Members section of Settings entirely when `localMode` is true

**Acceptance:** in local mode, Settings shows Business/Stores/Connect-your-AI but not Members.
Outside local mode, Members still works exactly as before.

---

## 3.26 — Existing businesses pick up default catalog field/type changes · `done`

`registerAllEntityTypes` (src/business/service.ts) only ever ran once, at business creation.
A tenant created before a default field's type or description changed in one of the
`registerXEntityTypes` functions kept the stale catalog row forever — the actual 3.22 bug
(`ingredient.allergens` registered as `'string'` when the column was always `text[]`) only got
fixed for *new* businesses; every business created before that fix still has the wrong catalog
row today, with no way to notice short of a developer manually checking.

- `Catalog.registerEntityType`/`addField`/`addRelation`/`registerUnit` upsert by
  `(tenant, key)` instead of plain-inserting, so re-running registration for a tenant that
  already has these rows updates them to match the current code instead of erroring
- `syncCatalogDefaults(db)`: re-runs `registerAllEntityTypes` for every existing business,
  called once at server startup (src/index.ts), before serving traffic
- Catalog metadata only — never touches a core table's actual data, so there is nothing to
  lose. A business's own custom entity types/fields (its own keys) are never touched, since
  this only re-registers the kernel's own fixed list of default keys

**Acceptance:** a tenant's stale `ingredient.allergens` catalog row (simulated in the test by
writing the old type directly) is corrected after `syncCatalogDefaults` runs, while the
ingredient's actual stored allergen data is untouched. Running it twice is a no-op. A
business's own custom entity type survives unchanged.

---

## 3.27 — Tests get their own database, never the real one · `done`

Found by the user: an automated test run and `npm run dev` resolved the same `DATABASE_URL`
— tests freely created and left behind thousands of businesses (4756 found in the real `void`
database) in exactly the database the user's own real NoodleFan data lives in. No separate
test database ever existed; `npm test`'s `pretest` hook ran `npm run migrate` against the
same database `npm run dev` serves.

- New `TEST_DATABASE_URL` (`.env`/`.env.example`), a separate database on the same Postgres
  server (`void_test` by default)
- `src/env.ts` refuses to start at all — for `npm run dev` too, not just tests — if
  `TEST_DATABASE_URL` is ever set to the same database as `DATABASE_URL`; under Vitest
  (`process.env.VITEST`), the effective `DATABASE_URL` it exports is silently
  `TEST_DATABASE_URL` instead, so every existing test file needs no code change
  to pick this up — src/db/client.ts and everything built on it already goes through
  `env.DATABASE_URL`
- `scripts/ensure-test-db.mjs` creates `void_test` if it doesn't exist yet (Postgres' own
  `POSTGRES_DB` only auto-creates the main database); `scripts/migrate-test-db.ts` migrates
  it. `pretest` now runs these instead of migrating the real database
- CI (`.github/workflows/ci.yml`) sets `TEST_DATABASE_URL` alongside `DATABASE_URL`

**Acceptance:** `npm test`'s own tests confirm the effective `DATABASE_URL` under Vitest is
`TEST_DATABASE_URL`, and that starting with the two set equal throws immediately. Running
the full suite leaves the real database's row counts exactly unchanged (checked directly:
4756 businesses before and after) while the test database gains the test-created rows.

One pre-existing flakiness this surfaced, not introduced by it: `tests/local-ai-settings.test.ts`
depends on being the *only* "real owner" (`resolveLocalModeUser`, src/auth/local-owner.ts) in
whatever database it runs against — true by sheer numbers in the old, 4756-business database,
not guaranteed in a smaller one when other test files' leftover owners happen to total exactly
one at the moment it runs. Logged below under Unsorted rather than fixed here — it's a test
hygiene gap across many files, not something this item's scope covers, and it was already
there, merely invisible.

---

## Findings from the first real data entry — read before 3.28–3.38

> 2026-12-27. The owner's Claude entered NoodleFan's legacy Google Drive data through the MCP
> tools: 8 suppliers, 80 ingredients, 108 quotes, 16 recipes with 134 lines, 6 channels, 8
> dishes, every row traced to a source. The mechanism works. These items are what got in the
> way, most urgent first. **That data is real: never wipe, reseed or rewrite it.**

---

## 3.28 — Approving a pending change that contains a date fails · `done`

Bug, blocks the owner now. Approving any pending create or update with a date field returns
500: `value.toISOString is not a function`. `change_records.patch` is JSON, so the date comes
back as a string and `Writer.approve` passes it straight to a timestamp column. Affects quotes,
dish prices, orders and expenses, singly and in bulk.

- Convert stored values by catalog field type on approve, and on undo and conflict checks,
  which read the same JSON. Check binary fields too
- Six real quotes are waiting in the owner's queue (小米辣, 大葱, 蒜苗, 腌萝卜, 山楂, 白芷). They must
  become approvable as they are, without being re-entered
- One bad record in a bulk request reports its own error and does not fail the rest

**Acceptance:** a low-confidence quote and a dish price, both proposed over MCP, are approved in
the UI and take effect. Undoing a change to a dated field restores the original date.

---

## 3.29 — A dish made from a batch recipe costs one portion, not the batch · `done`

Bug. `GET /dishes/:id/cost` defaults to the recipe's whole yield. 茶叶蛋 (a pot of 15) shows
$1.64 instead of about $0.11, on every page that shows dish cost.

- A dish states how much of its recipe one sale uses; default 1 of the recipe's yield unit
- Every caller uses it: dish page, overview, views, triggers

**Acceptance:** 茶叶蛋 costs 1/15 of the batch. Dishes whose recipe yields 1 serving are unchanged.

---

## 3.30 — The AI connection follows the current business · `done`

After the database was wiped and set up again, the running MCP process kept its old business id.
Every tool answered `no entity type "store" in the catalog`, and only quitting and reopening
Claude Desktop fixed it. Nothing said so.

- Resolve the business per call in local mode, not once at startup. Starting before setup must
  work too: tools answer "finish setup in the browser first" and then start working by themselves
- If the connected business no longer exists or changes, say so in the tool result
- A tool that says which business and store the AI is connected to

**Acceptance:** with Claude Desktop left running, wipe a test database, set up again and switch
business in Settings; the next tool call works against the right business without a restart.

---

## 3.31 — Let the AI check its own work · `done`

- Tools to read a dish's cost line by line, and the overview's needed-attention list. Today the
  AI can enter everything but cannot see whether any cost computes
- Results and errors use names, not ids: `no preferred quote for ingredient fd9aa036-…` must say
  小米辣. The overview shows the same raw id to the owner; fix both
- `search_*` stops silently at 100 rows (there are 108 quotes and 134 recipe lines). Return the
  total and allow paging. Match partial names
- `resolve_entity` returned nothing for "BEEF BRISKET BNLS" although 牛腩 / beef brisket exists,
  because nothing is indexed until `index_entity` is called per field. Index names automatically
  on create and update, and backfill existing rows. Without an API key, fall back to text matching
  and say so

**Acceptance:** after entering a dish, the AI alone reports its cost and names exactly what is
missing. "BEEF BRISKET BNLS" resolves to 牛腩 for data already in the database.

---

## 3.32 — Enter related rows in one go, with a precise source · `done`

- Rows can refer to each other by name or by a temporary key, within and across entity types in
  one call. Today every quote and recipe line needs ids copied from an earlier response. An
  ambiguous name is an error listing the candidates, never a guess
- A recipe can be created together with its lines, all or nothing
- A row can state where in the source it came from (sheet, row, section). `batch_create` now
  records its own position in the call as "row N", which is not the row in the sheet
- A source can be a link (Google Drive and others) with a title, opened from the UI, instead of a
  small text file containing the link
- Short results: ids and status by default, not the full stored record

**Acceptance:** a recipe with 15 ingredients and one sub-recipe is entered in one call using names
only, and each line opens its Google Doc.

---

## 3.33 — Review many new prices at once · `done`

Every platform price must be confirmed one at a time. Eight dishes on four platforms is about 30
clicks before the owner has a menu; the full menu is over 100.

- Refines rule 8: *first* prices, where none existed, can be reviewed as one table (dish ×
  channel) and approved together after an explicit confirmation. *Changing* an existing price or
  an allergen stays individual. Record this in `CLAUDE.md`
- The table highlights what looks wrong: below cost, or far from the same dish elsewhere

**Acceptance:** 30 new prices from an import are approved in one reviewed step; a later change to
one of them still needs its own confirmation.

---

## 3.34 — Unknown amounts are visible, not silently missing · `done`

The recipes say "适量" or "待定" for lard, onion, dried chili and others. A line needs a quantity,
so they could only be left out, and the cost looks complete while being too low.

- A recipe line may have an unknown quantity, with a note ("适量", "半块")
- Cost shows the total so far, marked incomplete, and lists what is missing: unknown amounts and
  ingredients without a quote. Never presented as the final cost; other blocks receive it as
  incomplete
- An ingredient can be marked as costing nothing (water), instead of the $0 quote from a supplier
  called 自备 used now

**Acceptance:** adding 猪油 "适量" to 江西香辣牛肉泡粉 keeps its partial cost, marks it incomplete
and names 猪油.

---

## 3.35 — Ingredient categories and fuller quotes · `done`

- User-defined ingredient categories (nothing preset by cuisine). Food, packaging, drinks and
  cleaning supplies currently share one list; cleaning supplies were held back for this reason
- On a quote: brand and specification, pack size and pack price (per-unit price calculated from
  them), minimum order, whether it is an estimate, and a note. `quoted_at` may be unknown: the
  old sheet had no dates, so all 108 quotes carry the sheet's last-modified date

**Acceptance:** "US Foods, Ibp Choice 120 Deckle Off, #6996065, $5.31/lb" is stored in full. The
ingredient page filters by category. "50 lb, $8.51" yields $0.1702/lb.

---

## 3.36 — Dish details, and dishes without a recipe · `done`

- Menu category, Chinese and English descriptions, active or paused
- Allergens shown per dish, derived from its ingredients through sub-recipes, plus ones stated by
  hand; a difference between the two is shown, never resolved silently
- A dish can exist without a recipe (cost "not known yet"), and a bought-in item such as a canned
  drink can be sold without inventing a one-line recipe

**Acceptance:** 兰州牛肉拉面 is entered with its price and no recipe. 可乐 is sold directly from the
ingredient. A dish using 生抽 lists soy and wheat.

---

## 3.37 — Choices, add-ons and combos · `done`

The old menu has required choices (thick, wide or udon noodles; tea egg or fried egg; spice level),
removals, paid add-ons, combos for one and combos for two. None fits today's model.

- **Write the data model as a proposal in the PR first and stop for the owner's answer** — a wrong
  model here is expensive
- It must answer: cost and price of a dish for a given choice, the default choice, add-ons with
  their own cost and price, a combo as existing dishes plus a drink choice at its own price

**Acceptance:** agreed in the proposal, using 天津黄汤牛肉拉面, 加牛肉 and 江西兄弟套餐 as cases.

**Decided 2026-12-27:** all four recommendations in `plan/proposals/3.37-choices-add-ons-combos.md`.
The amount and price of 加牛肉 and the contents of 江西兄弟套餐 are still to come from the owner; they are
data to enter, not code.

---

## 3.38 — Channel fees · `done`

A channel stores only names. The old data has rates (Fantuan 30%, DoorDash 30%, Uber Eats 23%,
direct pickup 2.6%) that have nowhere to go.

- Commission percentage and flat fee per channel, optionally per store, with an effective date.
  Old orders keep the fees they were charged (rule 6). Changing one is confirm-tier
- Storage only: margin per channel stays in Stage 4

**Acceptance:** a rate change next month does not alter what is recorded for this month.

---

## 3.39 — The Pending page shows names, not ids · `done`

Whoever confirms a change could not see what it was about: references were raw ids, types and
fields were catalog keys, reasons were internal codes. Requested by the owner 2026-12-27.

- Every entity type and field by its catalog name, in the reader's language
- Every id by what it stands for: the row itself, old and new references, ids inside
  definitions, who proposed or decided it — including rows that are themselves still waiting

**Acceptance:** no id and no internal code on the page, for any entity type; a price change on a
quote says which ingredient and supplier it is.

---

## 3.40 — Change many rows in one call · `done`

Found 2026-12-27 while preparing the second batch of real data. Creating many rows is one call;
changing them is one call per row. Giving the 80 existing ingredients a category, or the 108
existing quotes their brand and pack size, would take 188 calls.

- `batch_update`: rows identified by id or exact name, each with only the fields to change, and
  each through the Writer exactly like a single `update_<entity_type>`: same risk tier, conflict
  check, provenance and undo. A bad row is reported and the others still go through
- Quotes have no name: accept ingredient + supplier (+ price when one supplier has several); more
  than one match is an error listing them
- The Import page shows these runs too, so updates from a source are as traceable as creates

**Acceptance:** 80 ingredients get a category in one call by name. A batch that also changes one
allergen leaves only that row pending. Undoing one row leaves the others as they are.

---

## 3.41 — Owner screens: agree on the layout first · `done`

Found 2026-12-27, the first time the owner opened Void with real data in it. She could not tell what
"待处理" meant, or whether the page was meant for her or for developers. It is for her. The
functions are right; the pages are organised around our tables instead of her questions.
Rule 13 in `CLAUDE.md` is the standard for this item and for 3.42–3.45.

- **Home is drawn: `plan/proposals/3.41-home.html`.** It sets the style for the rest: layout,
  spacing, wording, filling in place. Improve details, keep it this simple
- Mock up the others the same way, linked from it: Needs your OK, Menu, one dish, Ingredients,
  Import, Settings. In Chinese, with NoodleFan's real dish names and amounts, checked at
  1920, 1366 and 390 px wide
- Plain is right at this stage; unusable is not. No charts, icons or animation for their own sake
- For each page: the one question it answers, the main action, what is behind "details"
- Starting point for the navigation, to be improved on: 首页 · 等你确认 · 菜单 · 原料 · 导入 ·
  设置. Orders and expenses appear once there are any
- No production code in this item. **Stop and wait for the owner's approval**

**Acceptance:** the owner opens the mock-up without an explanation and can say, for each page,
what it is for and what she would press.

---

## 3.42 — "Needs your OK" replaces Pending · `done`

Depends on 3.41. With 168 changes waiting there were only three decisions to make (158 prices,
4 platform fees, 6 estimated ingredient prices), and the page showed 168 rows.

- Name: 等你确认 / Needs your OK. One line says what it is: AI entered these, they take effect
  once you confirm, leaving them does no harm
- One card per decision, not per row: "158 个平台售价", "4 个平台抽成", "6 个估价的原料". The
  badge in the navigation counts decisions too
- Opening a card shows the table to check and one main button. Rule 8 stands: first prices are
  approved from the side-by-side table; replacing a price in force, or anything on allergens,
  is still one confirmation each, showing old → new
- Every change appears once. Today first prices are in the table and again below it, labelled
  "不能批量处理", which contradicts the table. The table also loads later than the list, so for a
  moment only the contradiction is visible
- Who, when, source, history and reject reasons go behind "详情"
- Say why something is flagged and what to do. A free drink swap inside a combo (extra price 0)
  is normal and must not be flagged "低于成本"; look at the whole combo's price instead
- An estimate can be corrected on the spot: type the real price, then confirm

**Acceptance:** with the real data as of 2026-12-27 the page shows 3 cards. The owner clears all
of them without scrolling a list of single changes and without asking what a word means.

---

## 3.43 — Home shows what matters, once · `done`

Depends on 3.41. Home listed 32 dishes with incomplete cost, about 150 lines, nearly all of them
the same dozen or so gaps repeated in every combo.

- Three blocks as in `plan/proposals/3.41-home.html`: needs your OK across the top, dish costs on
  the left, what is missing on the right. On 2026-12-27 everything sat in one column with the
  right 45% of a wide screen empty
- A missing price or amount is filled in on Home itself and saved with undo. Ask for the
  supplier only if it cannot be told; leaving it out must not block saving
- Sales appears only once there are orders; recent activity sits behind a link
- Group by cause: "牛油没有价格 — 影响 N 道菜", most dishes affected first, first five shown, the
  rest behind "全部". Pressing one goes straight to where it is filled in
- A dish with only small unknown amounts ("适量") is shown as "约 $1.49，还差 3 样", never as if
  nothing were known, and never as a final cost
- Recent activity in plain words, one line per action: "AI 录入了 134 个平台售价", not
  `dish_price · create · local-ai`, and no `provenance` lines
- Database, job queue and live connection are hidden while they work. If one fails, say what
  the owner should do. The details live in Settings
- Counts update live like the badge does: on 2026-12-27 the badge said 168 while Home still
  said 164
- `get_needed_attention` returns the same grouping, so the owner's AI and the page agree

**Checked on the real data 2026-12-28 (branch at `91b8371`) — not ready to merge:**

- The dish table lists every dish and combo (49 rows), so the page is 2600 px tall with the right
  side empty: the exact complaint this item exists for. Show the main dishes sold singly, about
  eight, the rest behind "全部"; sides, drinks and combos are not on Home
- `GET /overview/needed-attention` took 3 s when idle and 13 s while data was being entered, and
  the page is blank meanwhile. Every write starts it again before the last one finished. Cost many
  dishes in one go, let a burst of writes cause one refresh, and keep showing the last result.
  **Home and the price table open within 1 s on the real data**
- The wording is not the mock-up's: "缺少首选报价", "配方没写数量 (适量（待定）)", Chinese and
  English names together. Use its questions ("牛油多少钱一磅？") in the display language
- A missing amount has no "填用量" button, only a missing price has one
- An ingredient whose estimated price waits for confirmation is still listed as missing
- "没有配方" should read as that, not as "还差 1 样"; 14 new dishes have none yet, so group them:
  "14 道菜还没有配方"
- Column headings do not line up with the numbers under them

**Acceptance:** with the real data, everything that needs work fits on one screen, each cause
listed once with the number of dishes it affects.

**Fixed 2026-12-28, checked again on the real data:**

- Dish costing now runs concurrently (up to 8 dishes at once) instead of one at a time.
  `GET /overview/needed-attention` on the real data went from 3–13 s to consistently ~1–1.2 s.
  Not quite always under 1 s — the remaining time is round trips to the WSL-hosted Postgres, not
  redundant queries, so going further means either a bigger connection pool or a cache; a cache
  was ruled out for now since a stale read could show a wrong cost right after a price change
  (rule 6, rule 9). The page itself now keeps showing its last result while refetching
  (`placeholderData: keepPreviousData`), and a burst of writes (e.g. the AI entering 200 prices)
  coalesces into one refresh instead of one per write (`useLiveUpdates.ts` debounces the
  `overview` query key by 500 ms)
- The dish table excludes combos (by `dish_components` membership — the one structural,
  language-neutral signal the schema has for "this dish is made of other dishes") and shows the
  first 8 (incomplete first), rest behind "全部". **Sides and drinks are still listed** next to
  mains: there is no schema-level "course/kind" field to tell a side or a drink from a main
  dish without hardcoding this tenant's own category names, which rule 11 forbids. Logged as a
  new Unsorted item below rather than guessed at
- An ingredient whose estimated price is pending the owner's confirmation no longer lists again
  as missing on Home (it already shows once, under "需要确认的估价")
- "没有配方" dishes are grouped into one entry ("17 道菜还没有配方") instead of one row each
- A missing amount now has its own "填用量" button next to "填用量"'s missing-price sibling,
  filling every recipe line still at "适量" for that ingredient at once (there is one
  `recipe_line` per ingredient per sub-recipe, shared by every dish that uses it — never one
  real amount that legitimately differs row to row for the same ingredient)
- Wording now follows the mock-up's own questions ("牛油多少钱一磅？"), in the display language
  only (fixed a real bug while here: the human list endpoint returns the raw DB row's camelCase
  property names, not the catalog's snake_case keys that the AI-tool endpoints use — the
  "ask for the supplier only if it cannot be told" lookup was silently always asking)
- Column headings now line up with their numbers (`<th>` was missing the `ok-n` class its `<td>`
  siblings had)

---

## 3.47 — The AI can take back what it proposed · `done`

**Do this right after 3.43; it blocks the owner.** Found 2026-12-28 while entering the current menus.
158 prices from September were still waiting for her when the platforms' current prices arrived. Of
the 134 channel prices, 15 are still right. The AI cannot withdraw its own proposals, and she can
only refuse them one by one. Entering the new prices would put both in the same card, where the
ones proposed twice start unticked and the stale ones stay ticked: one press confirms the wrong ones.

- A tool to withdraw pending changes the same AI proposed: by id, by source, or by type. Only
  while pending. Withdrawing is not a decision about data in force, so rule 8 is untouched;
  history shows "AI 撤回了" · **done**
- ~~A new proposal by the same AI for the same value replaces its own pending one instead of
  standing beside it~~ moved to 3.51
- ~~"Needs your OK" separates first prices by the document they came from, and each card can be
  declined as a whole, with undo~~ moved to 3.51

**Acceptance:** 158 pending prices are withdrawn in one call and 201 others proposed; the owner sees
only the new ones. The AI cannot withdraw what the owner or another AI proposed. (The `withdraw_changes`
tool ships here; running it against the real 158/201 is the owner's own AI's job, not Claude Code's —
see "Stage 3 acceptance" below.)

---

## 3.50 — `needed-attention` and the first-prices table open in under 1 s, for real · `done`

**Do this now, right after 3.47, before 3.48.** Found 2026-12-28: on the 43-dish test fixture,
`GET /overview/needed-attention` issues 2599 queries; de-duplicated, only 354 distinct queries are
actually needed — the unit-conversion table alone is read 154 times. 3.43's fix (concurrent per-dish
costing) made this *feel* faster by overlapping round trips, but the query count itself was never
cut; that is why real data still sits at ~1.1 s instead of safely under 1 s.

- Share data already read within the same request — or read each shared table once, up front —
  across every dish's cost computation inside one `getNeededAttention` call. Scope the sharing to
  that one request only; never cache across requests, so a write right after still sees the fresh
  value (rule 6, rule 9)
- `GET /change-records/first-prices` was not touched by 3.43 and has the same shape of problem.
  Fix it the same way, not a second mechanism
- Both pages open within 1 s on the real data. The PR states the before/after wall-clock time and
  query count for each
- Home's top dishes: order by takeout (自取) price, descending, and take the first 8 — mains sort
  to the top on their own because they cost more, with no hardcoded category/course name (rule 11)

**Acceptance:** on the real data, both pages open in under 1 s, and the PR's description states the
before/after time and query count for each. Home's first 8 dishes are ordered by takeout price,
highest first, with no hardcoded dish category anywhere in the code.

---

## 3.52 — Performance tests, so it stays fast · `in review`

**Do this next, before 3.48.** Asked for by the owner 2026-12-28. Home took 3–13 s and the price table
7 s on the real data while every test was green: nothing looked at speed. 3.50 fixed it by going
from 1839 to 335 and from 4270 to 474 queries. Nothing stops it from creeping back.

- **Count queries, not milliseconds, in CI.** A count is the same on every machine; a time limit on
  a shared runner fails at random and gets ignored. A helper runs a function or a request and
  returns the number of queries and how many were repeats
- **It must not grow with the data.** Run each covered endpoint on a small business and on one ten
  times as large, and check growth against what the page has to load. Reading the same row again
  within one request fails the test and names the query
- A generated business for this, nothing real in it: 200 dishes, 30 combos, 300 ingredients, 600
  quotes, 1500 pending changes, 5000 orders with lines. Built once per run, reproducible
- Covered from the start: Home, needs-your-OK and its price table, dish cost and options, search and
  the entity lists, Import, sales summary, `create_records` and `batch_update` with 300 rows, and
  approving 200 changes. A new page or AI tool that reads or writes data adds itself here
- A budget per endpoint in one file. Raising one is allowed, in the same PR, with the reason
- **Time is checked too, separately:** `npm run perf` prints time and queries per endpoint before and
  after a change. Target on a normal PC: a page's data within 1 s, a write within 2 s. CI runs it
  with a wide limit (5 times the target) that only catches a collapse
- In use: a request over 1 s is written to the local log with its path, time and query count, and
  Settings shows the slowest ones under developer details. No data values in the log

**Acceptance:** undoing 3.50 makes CI fail and name the endpoint and the repeated query. A test that
costs dishes one by one with a query each fails too. The suite adds less than 60 s to CI.

---

## 3.53 — Say when the AI's connection is running old code · `todo`

**Do this right after 3.52.** Found 2026-12-28: the owner updated Void, Claude kept the old MCP
process running (she hadn't fully quit it), and neither she nor her AI could tell — `get_connection`
worked fine, but the new `withdraw_changes` tool was simply missing, with nothing saying why. Item
3.46 already gives the HTTP server a `VOID_CODE_VERSION`/`instanceInfo()` so `scripts/launch.mjs` and
`stop.mjs` can tell an old instance from a current one; the MCP stdio process (`src/mcp/stdio.ts`) has
no equivalent today.

- The MCP process reads its own code version at startup (the same `VOID_CODE_VERSION` item 3.46
  already sets) and compares it against the version the current code on disk would report
- When they differ, say so in `get_connection`'s result and in the result of every write, in words
  the AI will pass on: "Void has been updated — please fully quit and reopen Claude", not a code or
  version number
- The Settings page's AI-connection section shows the same notice when it applies, with the exact
  steps to fully quit (not just close the window) for the platforms Void supports
- Better still, if the stdio process can pick up the new tool list and code without the user quitting
  anything — look into it, but don't block the notice on it being possible

**Acceptance:** update Void without restarting Claude — both the AI and the owner see the notice.
Restart Claude — the notice is gone.

---

## 3.48 — Stop using things that are out of date · `todo`

Found 2026-12-28. The owner asked to remove dishes and ingredients that are gone. A dish can be
paused; nothing else can be retired, by her or by her AI.

- Ingredients, suppliers, recipes, option groups and channels can be marked "不再使用". They leave
  lists, search, pickers and "missing" counts; past orders and history keep them; it can be undone
- Refuse with the list of dishes when something in use would be retired
- An option group can be taken off a dish. Today the link can only be pointed at another group
- Offer it: "这 4 种原料已经没有菜在用". `get_needed_attention` returns them too, so the owner's AI
  can propose it. An ingredient of paused dishes only counts as unused
- The dish list shows what is on sale by default; paused dishes sit behind "已停售"

**Acceptance:** with 台北夜市卤肉饭 paused, the ingredients only it uses are offered as unused, retired in
one step, gone from every list, and back after one undo.

---

## 3.49 — Platform offers and what is really received · `todo`

Do after 3.48, before the owner has her AI enter the offers. Asked for by the owner 2026-12-28: some
menu prices are set higher on purpose because the platform runs an offer on them, so a price alone
does not say what a sale brings in. Void has nowhere to record an offer.

- Offer: channel, optional store, name, dates (open-ended allowed), and what it applies to: whole
  order, dishes, or a category
- Kinds seen on NoodleFan's platforms: money off above an amount ("满 25 减 10"), money or percent off
  a dish, a fixed special price for new or returning customers with a daily limit, group-buy price
- Who pays for it, the restaurant or the platform, as a share; unknown stays unknown, never 0
- Whether commission is charged on the price before or after the offer, or not at all
- Offers change what is earned, so creating or changing one is confirm-tier. Past orders keep the
  offers they had (rule 6)
- A price that departs from the pattern on a channel with an offer is not flagged as odd; the
  offer is named instead
- Write a short proposal with three worked examples and stop for the owner's approval, as in 3.37.
  Margin after offers and commission stays in Stage 4

**Acceptance:** agreed in the proposal, using one whole-order offer, one dish offer and one the
platform pays part of.

---

## 3.51 — 3.47's leftover two: replace a stale proposal, decline a whole card · `todo`

Split out of 3.47 2026-12-28 so the urgent withdraw tool could ship on its own. Needs a natural key
for "the same value" (same entity, same field(s), same intended new value) and a redesign of the
existing `pendingFirstPrices` grouping logic before either can be built — do not guess at either
design here; scope it concretely in this item's own PR.

- A new proposal by the same AI for the same value replaces its own still-pending one instead of
  standing beside it (uses 3.47's `withdraw_changes`/`Writer.withdraw` under the hood, not a second
  mechanism)
- "Needs your OK" separates first prices by the document they came from, and each card can be
  declined as a whole, with undo

**Acceptance:** re-proposing a value already pending from the same AI leaves exactly one pending
record, not two. A first-prices card from one source document can be declined in one step and
undone in one step, without touching another source's card.

---

## 3.44 — Find things the way an owner looks for them · `todo`

Depends on 3.41. "Data" opens on 17 type names (选项组, 渠道费用, 报价…), which is our schema.

- Menu: dishes by menu category; opening a dish shows cost, price per channel, recipe, choices
  and add-ons together on one page
- Ingredients and suppliers: opening an ingredient shows its price at each supplier, which one
  is used, and the dishes it goes into
- One search box finds a dish, ingredient or supplier by Chinese or English name
- Option groups, fees, conversions and the like are reached from the thing they belong to. The
  generic browser stays, under Settings, for everything else

**Acceptance:** starting from Home, the owner finds "天津黄汤牛肉拉面 on DoorDash" and "who sells 牛腩
cheapest" in at most three presses each.

---

## 3.45 — Plain words everywhere · `todo`

Depends on 3.41. Apply rule 13 to what 3.42–3.44 did not touch.

- Import: "部分录入 285/443" reads as if something failed. Say "158 条等你确认" and link there
- Settings: currency, time zone and language are lists to choose from, not text boxes with
  `America/New_York` and `en`; developer details in a closed section
- Dates and times in the display language (2026年9月25日). No time of day on a date-only value
- A test fails when an entity key, status code or untranslated string reaches an owner page

**Acceptance:** no internal key, code or English status on any owner page in Chinese, and the
other way round in English.

---

## 3.46 — Start without hunting, and say when it is not started · `done`

Can be done before 3.41. After an update, Claude Desktop ran the new code against a database
that had not been migrated yet. Several tools answered only "Something went wrong". Starting Void
fixed it, but nothing said so, and the owner had to find `Start Void.cmd` in `C:\void`.

- First start offers a desktop shortcut and "start with Windows"
- No black window that must stay open: run it out of sight, with a clear way to stop it
- When the database is behind the code, every AI tool says so in both languages: Void was
  updated, start it once, then try again. The AI process never migrates by itself

**Acceptance:** after a restart of the PC Void is one double-click on the desktop, or already
running. With an un-migrated database every tool gives that message.

---

## Stage 3 acceptance — done by the user with their own AI, not a task for Claude Code

> Replaces item 3.5 (removed 2026-12-25 at the user's request). There is deliberately no
> status here: "next" must never pick this up.

Once 3.6–3.27 are done, **the owner feeds NoodleFan's real kitchen data in through their own
AI**, connected as in 3.17: suppliers, ingredients, quotes, recipes, dishes
and prices, channels, orders and expenses. They watch it arrive, correct it and approve it in
the UI. The session implementing this backlog does not enter, invent or seed real data.
Anything that gets in the way is a real gap and becomes a new backlog item.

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
- `provenance_id` missing from the other core tables: promoted to item 3.8 (2026-12-25).
- `src/db/seed-noodlefan.ts`'s quote sheet only prices 5 of 招牌江西炒年糕's 6 raw ingredients
  (牛腩/五花肉/年糕/白萝卜/酱油 are quoted; 水/冰糖/盐/白醋 — all four of 江西腌萝卜's other
  lines — are not). Calling 2.4's cost block against the real seeded tenant's
  招牌江西炒年糕 recipe currently throws `CostAggregationError` for whichever of those four it
  reaches first. Found while building item 2.9's Output test (which uses its own
  independent, fully-quoted fixture instead, like every cost-related test already does, so
  this didn't block that item). Not fixed here: picking real-looking prices for
  water/rock sugar/salt/vinegar is a data decision, not a code change.
- ~~Order-line modifiers (spice level, add-ons) are free text only.~~ Done in 3.37:
  `order_line_option` rows next to `order_lines.modifier_text`.
- `tests/auth.test.ts`'s "login attempts are rate-limited" test (item 3.9) has occasionally
  timed out (default 5000ms) during a full `npm test` run, but always passes in isolation
  immediately after — looks like plain timing sensitivity (11 sequential password-hash
  logins near the timeout under system load), not something introduced by 3.9, 3.10 or
  3.11's own changes (every full-suite run across those three items has otherwise been
  160/160, then 170/170 green). Noticed while working item 3.10; not fixed here since it's
  pre-existing flakiness, not a correctness bug — if it keeps recurring, either raise that
  test's own timeout or make the rate-limit check itself faster.
- `change_records` has no column linking it back to a `provenance` row, so item 3.13's own
  acceptance text ("a link to its source file and row") couldn't be built against real data
  — there's nothing on the change record itself to join through. Needs either a new
  `provenance_id` column (another forward-compatible add-column/backfill/drop-column
  migration, per CLAUDE.md's migration rule) or a documented decision that a change's
  provenance is only ever the provenance of the *row* it touches, not the change event
  itself. Found while implementing 3.13; not fixed there since it's a schema decision, not
  a one-line addition to that item.
- `ingredient.allergens` is catalog-typed `'string'` (`core-entities.ts`) but its real column
  is a Postgres `text[]` array (`core-schema.ts`). Worked around generically in item 3.14's
  edit form (detect any array-valued field at runtime, edit it as a comma-separated list) so
  nothing corrupts, but the catalog's field-type enum has no `'array'` type to describe this
  precisely — the AI tools and any future generic UI still see `'string'`. Needs either an
  `'array'` catalog field type or an explicit `itemType` modifier. Found while manually
  testing 3.14; not fixed at the catalog level there since it's a schema decision affecting
  every entity type, not a one-line fix for this one field.
- `wipeTenant` (already flagged above for `catalog_unit_conversions` etc.) also leaves behind
  `sessions` rows for the seed tenant's own users: re-running `npm run seed` after logging in
  through the UI fails `memberships_user_id_fkey` / a session FK, because the user row it
  tries to delete still has an active session. Hit twice this session (3.14's manual UI
  verification) and worked around by deleting the stray `sessions` rows by hand before
  re-seeding. `wipeTenant` should delete `sessions` (and check for `api_tokens`) scoped to
  the tenant's users before deleting the users themselves.
- `src/db/seed-noodlefan.ts` never calls `registerUnitConversion`, so neither fixture dish's
  cost can actually be computed against the seeded quotes: `招牌江西炒年糕`'s 年糕 and
  `台北卤肉饭`'s 五花肉 are both quoted in `lb` while their recipes use `g`, and
  `calculateCost` throws "no conversion path from g to lb" for each. Found while manually
  verifying item 3.14's dish cost breakdown (a good demonstration that one dish's failure
  doesn't hide the other — just not the "missing quote" case the acceptance text describes).
  Not fixed here: picking which conversions to seed is a data decision, and this sits next to
  the already-logged missing-quote-lines gap above, not a replacement for it.
- `raw_files` (provenance-schema.ts) has no status/outcome column at all — no way to tell
  "imported cleanly" from "received but never processed" from "processing failed". Item
  3.15's needed-attention design wanted an "imports with failed rows" check; with no real
  signal to back it, that check was left out of `getNeededAttention` entirely (not faked),
  and System Status reports an honest `lastFileReceivedAt` ("last file received") instead of
  a claimed "last successful import". **Resolved by item 3.16**: `import_runs`/
  `import_run_rows` (`src/db/import-schema.ts`) plus `src/import/service.ts`'s
  `getImportFiles` now derive a real per-file status (waiting/partly_entered/done/
  has_errors). `src/overview/service.ts`'s `getNeededAttention`/`getSystemStatus` were
  deliberately left unchanged in 3.16 (out of that item's own scope) — wiring an "imports
  with failed rows" needed-attention check and a real "last successful import" into the
  Overview page, now that the signal exists, is a small follow-up, not done here.
- Item 3.16's upload-time duplicate detection (`raw_files.content_hash`) is computed and
  checked only by the Import page's own upload code path (`POST /import/upload`), not
  generically in the Writer/catalog layer — deliberate, since rule 4 says raw files "accept
  anything" and an AI calling `create_raw_file` directly must stay unrestricted. A raw file
  the AI creates without supplying `content_hash` simply isn't duplicate-checked. If this
  turns out to matter in practice, the fix is computing the hash server-side on every
  `create_raw_file` call rather than trusting the caller to supply it — a behavior change
  for the generic tool, not a one-line addition to 3.16.
- `src/overview/service.ts`'s `getNeededAttention` can't deep-link "unmatched order lines" to
  just the unmatched ones — the generic entity list (`GET /entities/:entityTypeKey`, used by
  `DataPage.tsx`) only supports exact-match filters (`listEntityRows`), and "unmatched" means
  `dish_id IS NULL`, which that mechanism has no way to express. The Overview page links to
  the full `order_line` list instead. Needs either an `IS NULL` filter convention in
  `listEntityRows` or a dedicated endpoint — a schema/API decision, not a one-line fix for
  3.15.
- `src/db/seed-noodlefan.ts` creates `orders` rows but never any `order_lines` for them — every
  seeded order has zero line items. Found while manually verifying item 3.15's Sales section
  (the real sales numbers, and the "unmatched order lines" needed-attention check, read
  entirely from `order_lines`, so both show as empty/zero against the as-shipped seed data;
  verified instead with order lines inserted by hand, then removed). Sits next to the
  already-logged missing-unit-conversions gap above — picking realistic line items for the
  two fixture dishes is a data decision, not fixed here.
- `tests/local-ai-settings.test.ts`'s "status starts out not connected" test (item 3.19)
  intermittently gets a 403 instead of 200 during a full `npm test` run, though it always
  passes alone. Cause: `resolveLocalModeUser` (src/auth/local-owner.ts) falls back to the
  sentinel local-owner account only when *zero or two-or-more* distinct "real" owners exist
  anywhere in the database; many other test files (`business.test.ts` and others) create real
  owners via `initialiseBusiness` and never clean them up, so whenever the running total
  across every file happens to be exactly one at the moment this test fires, it resolves to
  some unrelated test's owner instead of the sentinel, and that owner has no membership on
  this test's brand-new tenant. Found while verifying item 3.27 (tests/real-database
  isolation) — before that item, the real database's 4756 accumulated businesses made
  "exactly one real owner" astronomically unlikely, which accidentally hid this; the much
  smaller `void_test` makes it a real, if still occasional, failure. Correct for production
  (a real local install has at most one real owner by construction) — this is test hygiene,
  not fixed here since cleaning it up properly means auditing every test file that creates a
  real owner and never removes it, not a one-line change to 3.19 or 3.27.
- Catalog fields have no stored order: `Catalog.getEntityType` returns them however Postgres
  happens to, so the generic form shows them shuffled (来源 first, 中文名称 last), and the order can
  change after a sync. Found while adding eight quote fields in item 3.35. The list now puts
  names first, but a real fix needs a `position` column on `catalog_fields`.
- The Overview page's recent activity still shows catalog keys (`quote · create · local-ai`) rather
  than names. `GET /change-records` now returns the names (3.39); only that list has to use them.
- A date-only value in a date field other than `effective_at` (e.g. `quote.quoted_at`) is still
  read as midnight UTC, which shows as the evening before in Boston. 3.38 fixed `effective_at`,
  where it decides which orders a price or fee applies to; the rest needs a look at existing rows.
- `npm test` never clears `void_test`: it holds over 4,000 businesses (306 MB) on the dev PC,
  and tests that walk every business get slower with each run. Found 2026-12-27 during 3.46,
  when some tests passed their 5-second limit on a busy PC. Recreate the test database (never
  `DATABASE_URL`) at the start of a run.
- **A supplier price entered by the AI takes effect at once, even when it replaces the one in
  use.** Creating a `quote` has risk tier `auto`; a newer `preferred` quote becomes the price in
  force, and setting `preferred` on an existing quote is `auto` too. Only an unsure entry waits.
  Rule 8 says changing a price always needs explicit confirmation. Found 2026-12-27 during 3.42,
  whose page already shows such a change on its own, now → new, once it does wait. To decide:
  confirm only when a price in force is replaced (a first price may still go in directly), and
  whether an owner typing the price in herself must confirm it again.
- Undoing the creation of a row also removes the rows that refer to it (undoing a supplier takes
  its quotes along) without recording that, so those changes still read as approved. 3.42's undo
  of a whole step avoids it by undoing the dependent rows first; undoing one change does not.
- `GET /change-records/first-prices` takes about 2 s on the real data (58 rows): it costs every dish
  one by one. Fine while the page reads it ahead of time; Home and Menu (3.43, 3.44) need every
  dish's cost as well, so a way to cost many dishes in one go is worth having then.
- **An option nothing is recorded for looks free.** "加辣", "手工拉面" or "加牛杂" without an
  option_change return `extraCost: "0"` and nothing in `missing`, although the tool says unknown is
  null, never 0. It needs a way to say "changes nothing" (不辣) apart from "not recorded yet".
  Found 2026-12-28.
- An option can be chosen up to N times on some platforms (Otter: "up to 3 per item").
  `allow_repeat` is only yes or no. Found 2026-12-28.
- A dish without a price on a channel falls back to its own price, so "not sold there" cannot be
  recorded: combos are only on Fantuan and HungryPanda, and a dish may be paused on one platform and
  on sale on another. Found 2026-12-28.
- Menus are read from the platforms' own pages by the owner's AI, about 200 prices at a time.
  Comparing a fresh menu with what Void has and proposing only the differences (new, gone, changed)
  would make this a weekly habit rather than a project. Found 2026-12-28.
- Nothing in the schema says a dish is a "main sold on its own" vs. a side, a drink, or a
  combo — only "is this dish built from other dishes" (`dish_components`) is structural and
  language-neutral. 3.43's Home dish table uses that to drop combos, but sides and drinks still
  list next to mains; naming NoodleFan's own menu-category labels to filter further would
  hardcode one tenant's language into kernel-adjacent code (rule 11). Would need a real field —
  maybe a `role`/`kind` on `menu_category` or `dish` itself, defined as data like everything
  else. Found 2026-12-28 while fixing 3.43's "sides, drinks and combos are not on Home".
