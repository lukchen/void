# Void — Engineering Rules

This file is Claude Code's default context on every start. It governs how all code in
this repo is written. Change it carefully.

Current as of 2026-12-24, aligned with `plan/plan.md` v1.3.

---

## What this is

Void is a back-of-house data platform for restaurants — any cuisine, any size, any
language. It stores everything about the operation and lets the owner ask questions in
plain language, get judgments, and receive alerts.

Customer zero is **NoodleFan 粉面王** in Boston. **Every stage ships into a real kitchen
before it ships to anyone else.**

- Full plan: `plan/plan.md` (Chinese, intentionally)
- Architecture log: `plan/history.md`
- Backlog: `plan/backlog.md`

**Read the plan and the top entries of the history log before writing code.**

---

## The idea that governs everything: a light kernel

The kernel does two things only: **store data well** and **provide blocks**.

Everything else — including the default features Void ships with — is a **composition of
blocks, stored as data**. Developers, users and the AI build features the same way,
through the same mechanism. Default features get no privileged code path.

When a feature cannot be composed from existing blocks, **add a block. Never hardcode the
feature.**

The test for any change: *did it make the kernel heavier, or the blocks stronger?* If
heavier, it is probably wrong. Say so in the PR rather than shipping it quietly.

---

## Repo layout

```
plan/     Planning docs — why and what. No code here.
app/      Product code
  src/
  tests/
.github/  CI
```

---

## Stack

Reconfirmed 2026-12-23 against the constraints in `plan.md` §6. Every constraint there
(exact decimals, one database, vector search, graph queries, background jobs,
definitions-as-data) is satisfied by a single Postgres instance, so the stack stands.

| Layer | Choice | Why |
|---|---|---|
| Database | Postgres 16+ | One instance holds all five data layers: `numeric`, JSONB, recursive CTEs (the graph layer is plain tables + recursive CTEs, not a separate graph extension — see `plan/history.md` 2026-12-24), `pgvector` |
| Backend | TypeScript + Hono + Drizzle + Zod | Zod is the single definition source (rule 2) |
| Runtime | Long-running container (not serverless) | Recompute, imports and scheduled triggers need a resident process |
| Queue | pg-boss (same Postgres instance) | No second datastore to back up or lose |
| Frontend | React + Vite + TanStack Query/Table | |
| Tests | Vitest | |

**Do not introduce**: a separate graph database, a separate vector database, Redis, a
second query builder, or a full UI component suite. All five data layers live in the one
Postgres instance — backup, migration and permissions then have exactly one home.

To add any dependency, justify it in the PR.

Still open (decide when the item that needs it comes up, and log the decision in
`plan/history.md`): production deployment target and cost. Hosting *dev/CI* Postgres on
Supabase specifically is settled, not open — the only Supabase project in this org is an
unrelated live production system; see `plan/history.md` 2026-12-24.

The wire format for AI tools is plain HTTP tool definitions, generated from the semantic
catalog at request time (`GET /tools` lists them, `POST /tools/:name` executes one) —
decided 2026-12-24 for item 1.8; see `plan/history.md`.

---

## Hard rules

These are constraints, not suggestions. Code that violates them gets reverted.

### 1. Money and weight are `numeric`, never float

Use Postgres `numeric`. In TypeScript, pass values as strings or through a decimal library
— never `parseFloat` and then compute. Get the money wrong by one cent and the product
loses all credibility.

### 2. Define once in Zod, derive everything

Each domain schema is defined in exactly one place and derives: runtime validation, TS
types, OpenAPI docs, and AI tool definitions. **Never hand-write a second type or a second
validator.** They will drift.

### 3. Definitions are data

Entity types, fields, relations, units, metrics and features live in the **semantic
catalog**, as rows — not as hardcoded tables or hardcoded TypeScript. Adding an entity
type must not require a migration or a deploy.

The exception is the core tables (rule 4): their *shape* is migrated code, but their
*description* is registered in the catalog in the same format as everything else, so the
AI sees one uniform map.

### 4. The five data layers, and who may touch them

```
raw files        invoice photos, platform reports, spreadsheets, voice transcripts
                 — accept anything, never mutate, always carry source + timestamp
core tables      ingredients / suppliers / quotes / recipes / dishes / channels /
                 orders / expenses — strongly typed, exact decimals, tenant_id
graph layer      entities and relations created by users or the AI, without migrations
vector index     semantic vectors over names, invoice text and notes — entity
                 resolution and meaning-based search
semantic catalog the complete description of all of the above — the AI reads this first
```

**The AI never writes SQL against the core tables.** It calls tools generated from the
semantic catalog. Numbers come from calculation blocks, never from an ad-hoc query the AI
wrote itself.

### 5. One metric, one definition

Whether "margin" includes packaging, includes platform commission, uses list price or net
price — decided once, in one place, and no second formula is allowed. This applies equally
to metrics a user defines through blocks. The formula must be displayable to the user.

**Two different answers to the same question is the fatal failure mode for this kind of
product.**

### 6. Current values recompute; historical values are frozen

When a supplier price changes, current cost follows. But the cost recorded on a past order
is a snapshot taken at order time and **never changes**. Otherwise today's price increase
silently rewrites last month's profit.

### 7. Multi-tenant columns from day one

Every business table and every catalog row carries `tenant_id`. The permissions UI can
come later; the column cannot be added later.

### 8. AI writes land in `pending`

Anything the AI produces is written as pending and takes effect only after a human
confirms. Tiered by risk: adding a new ingredient may auto-approve. **Changing a price,
changing allergens, or pushing to a delivery platform always requires explicit human
confirmation** — whether that action came from kernel code or from a feature a user
composed from blocks.

One refinement (item 3.33): a **first** price, where none was in force, may be approved
together with others — only from a table that shows them side by side (dish × channel),
flags what looks wrong, and takes an explicit confirmation. Replacing a price in force, and
anything touching allergens, stays one confirmation each.

### 9. Every value carries provenance and is reversible

You must be able to click from a `$3.46/lb` back to the invoice line it came from. Every
write can be rolled back.

### 10. Features are composed, never hardcoded

A feature is a row, not a module. Default features (cost, menu, quotes, channel margin,
sales) are built from the same blocks a user would use, and ship as **official feature
packs**. A user editing an official feature forks their own copy; official updates are
offered, never forced.

If you find yourself writing bespoke code for one feature, stop — you are meant to be
adding a block.

### 11. The kernel is cuisine- and language-neutral

No kernel, block or catalog default may assume a cuisine or a language. Anything specific
to one (Chinese pickling steps, Japanese trim loss) is expressed as data and features.
All user-visible text is translatable from day one; names and notes are stored with their
language, not normalised to English.

### 12. Never hold customer credentials

Do not store delivery-platform logins. The user always authenticates themselves; Void acts
only inside an already-authenticated session. Prefer official report exports over live
page scraping.

### 13. Every screen is for the owner, and explains itself

The user is a busy restaurant owner, not a developer. UI, layout and functions must be
intuitive without instructions:

- **Conclusion and next step first.** A page answers one question and has one obvious main
  action. Details open on demand
- **Her words, not ours.** No table names, entity keys, status codes, actor names or system
  health on an owner page
- **Group by decision.** 158 prices from one sheet are one thing to check, not 158 rows. The
  same problem is never listed twice
- **Say what happens** when she presses, and when she does nothing. A warning says why and what
  to do; never warn about something normal
- **Never contradict** another part of the same page
- **Simple, and easy to use.** Few blocks, no decoration, nothing shown that has no data yet.
  What is there must work well: fill in and fix things in place, see that it was saved, undo it
- **Use the width.** On a wide screen related blocks sit side by side; no long single column
  beside empty space. On a phone they stack, most urgent first, with no sideways scrolling

A page that needs explaining in chat is a bug. This governs how things are shown; it relaxes
nothing in rules 8 and 9.

---

## Picking up work

The backlog lives in `plan/backlog.md`. It is ordered.

**When the user says "next"** (or anything equivalent — "continue", "keep going", "next
task"):

1. Read `plan/history.md` top entries, then `plan/backlog.md`, and take the **top item
   whose status is `todo`**.
2. Re-read the hard rules above. They are binding.
3. Set that item's status to `in progress` and branch: `feat/<item-number>-<short-slug>`,
   e.g. `feat/1-2-catalog`.
4. Implement it. Tests first for anything touching money, units, or recipe scaling.
5. `npm test` and `npm run typecheck` green locally before opening the PR.
6. Open a PR titled `[<item number>] <item name>`. In the description, list which
   acceptance criteria you verified and how.
7. Set the item's status to `in review`.
8. Once CI is green and nothing is failing, merge the PR yourself — **don't wait for a
   human go-ahead.** Set the item's status to `done` after merging.

**If CI is red, or you aren't actually confident the feature works, stop and fix it —
never merge past a real failure.** This step is about not blocking on a human rubber
stamp when the work already checks out, not about lowering the bar for "checks out."

**Do not bundle items.** One backlog item, one branch, one PR — even when two items look
small enough to do together.

**When the spec is ambiguous, stop.** If an acceptance case does not fit the design you are
building, or the item leaves a real decision unmade, say so in the PR description (or ask,
if you have not started) rather than guessing. A wrong data model is far more expensive
than a delayed one.

**Found work that should exist but isn't listed?** Append it to the "Unsorted" section at
the bottom of `plan/backlog.md`. Do not silently implement it.

---

## Workflow

### Per task

1. Branch from main (see "Picking up work" for backlog-driven naming)
2. **Write the test first**, especially for pure logic — cost, unit conversion, margin
3. `npm test` green locally
4. Open a PR; merge only after CI is green

### Testing

- **Anything touching money, unit conversion, or recipe scaling must have unit tests.**
  This is the core of the product; when it's wrong, nobody notices until the numbers are
  wrong.
- Test against real data. The canonical fixtures are NoodleFan's: Jiangxi pickled radish
  (sub-recipe + yield loss + scale to an arbitrary weight), Taipei braised pork rice (one
  pot yields 20 servings), and the supplier quote sheet (one ingredient, five suppliers).
- **Speed is part of correct.** Anything that reads or writes many rows has a query-count test
  on a large generated business (item 3.52). The count must not grow with every dish, and the
  same row is never read twice in one request.
- Write tests so breakage is caught immediately — not to hit a coverage number.

### Migrations

Drizzle. **Forward-compatible only**: add column → backfill → drop column, across three
separate releases. No single destructive change.

### Commits

English, one line that says what changed. Not "update" or "fix bug".

---

## Commands

```bash
cd app
npm install
npm test            # unit tests
npm run test:watch  # during development
npm run typecheck
```

---

## Architecture history

`plan/history.md` is the dated log of every architecture change — what changed, when, why,
and what it superseded.

- **Read its top entries before starting any work.** It tells you which docs are current
  and which are stale. Where this file conflicts with a newer entry there, the newer entry
  wins.
- **Append an entry whenever you change** the architecture, development stages, principles,
  tech stack, or these rules. Newest first. Never rewrite old entries; to reverse a
  decision, add a new entry saying what it supersedes and why.
- Fill in the commit hash once the change is committed.

In six months nobody will remember why — that file is the answer.
