# Void — Engineering Rules

> **Partly stale as of 2026-12-06.** The stack, data layering and cost/margin implementation below predate the current plan (`plan/plan.md` v1.3). Read `plan/history.md` before writing code. The workflow rules and the numeric/provenance/pending/credential rules still apply.

This file is Claude Code's default context on every start. It governs how all code in this repo is written. Change it carefully.

---

## What this is

Void is a back-of-house data platform for small Chinese restaurants — it stores everything about the operation and lets the owner ask questions in plain language, get judgments, and receive alerts.

Customer zero is **NoodleFan 粉面王** in Boston. **Every stage ships into a real kitchen before it ships to anyone else.**

Full plan: `plan/plan.md`. Feature backlog: `plan/features.md`. **Read the plan before writing code.** (Plan docs are in Chinese; that's intentional.)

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

| Layer | Choice |
|---|---|
| Database | Postgres |
| Backend | TypeScript + Hono + Drizzle + Zod |
| Runtime | Long-running container (not serverless) |
| Queue | pg-boss (same Postgres instance) |
| Frontend | React + Vite + TanStack Query/Table |
| Tests | Vitest |

**Do not introduce**: graph databases, Redis, a second query builder, or a full UI component suite.
Every extra component is one more thing that can break at 2am. To add a dependency, justify it in the PR.

---

## Hard rules

These are constraints, not suggestions. Code that violates them gets reverted.

### 1. Money and weight are `numeric`, never float

Use Postgres `numeric`. In TypeScript, pass values as strings or through a decimal library — never `parseFloat` and then compute.
Get the money wrong by one cent and the product loses all credibility.

### 2. Define once in Zod, derive everything

Each domain schema is defined in exactly one place and derives: runtime validation, TS types, OpenAPI docs, and AI tool definitions.
**Never hand-write a second type or a second validator.** They will drift.

### 3. AI reads the metrics layer, never raw tables

Data layering:

```
raw            invoice photos, platform reports, spreadsheets, voice transcripts
               — accept anything, never mutate, always carry source + timestamp
  ↓ AI extraction
core tables    ingredients / recipes / quotes / dishes / orders / expenses — strongly typed
  ↓ recompute on dependency change
derived        current cost, margin, net price per channel — materialized
  ↓
metrics        the single canonical definition of each metric
  ↓
AI and API read only this layer
```

A metric has exactly one definition. Whether "margin" includes packaging, includes platform commission, uses list price or net price — decide once, and no second formula is allowed.
**Two different answers to the same question is the fatal failure mode for this kind of product.**

### 4. Current values recompute; historical values are frozen

When a supplier price changes, current cost follows. But the cost recorded on a past order is a snapshot taken at order time and **never changes**.
Otherwise today's price increase silently rewrites last month's profit.

### 5. Multi-tenant columns from day one

Every business table carries `tenant_id`. The permissions UI can come later; the column cannot be added later.

### 6. AI writes land in `pending`

Anything the AI produces is written as pending and takes effect only after a human confirms.
Tiered by risk: adding a new ingredient may auto-approve. **Changing a price, changing allergens, or pushing to a delivery platform always requires explicit human confirmation.**

### 7. Every value carries provenance and is reversible

You must be able to click from a `$3.46/lb` back to the invoice line it came from. Every write can be rolled back.

### 8. Never hold customer credentials

Do not store delivery-platform logins. The user always authenticates themselves; Void acts only inside an already-authenticated session.
Prefer official report exports over live page scraping.

---

## Picking up work

The backlog lives in `plan/backlog.md`. It is ordered.

**When the user says "next"** (or anything equivalent — "continue", "keep going", "next task"):

1. Read `plan/backlog.md` and take the **top item whose status is `todo`**.
2. Re-read the hard rules above. They are binding.
3. Set that item's status to `in progress` and branch: `feat/<item-number>-<short-slug>`, e.g. `feat/1-2-units`.
4. Implement it. Tests first for anything touching money, units, or recipe scaling.
5. `npm test` and `npm run typecheck` green locally before opening the PR.
6. Open a PR titled `[<item number>] <item name>`. In the description, list which acceptance criteria you verified and how.
7. Set the item's status to `in review`.

The human sets `done` after merge. Never mark an item `done` yourself.

**Do not bundle items.** One backlog item, one branch, one PR — even when two items look small enough to do together.

**When the spec is ambiguous, stop.** If an acceptance case does not fit the design you are building, or the item leaves a real decision unmade, say so in the PR description (or ask, if you have not started) rather than guessing. A wrong data model is far more expensive than a delayed one.

**Found work that should exist but isn't listed?** Append it to the "Unsorted" section at the bottom of `plan/backlog.md`. Do not silently implement it.

---

## Workflow

### Per task

1. Branch from main (see "Picking up work" for backlog-driven naming)
2. **Write the test first**, especially for pure logic — cost, unit conversion, margin
3. `npm test` green locally
4. Open a PR; merge only after CI is green

### Testing

- **Anything touching money, unit conversion, or recipe scaling must have unit tests.** This is the core of the product; when it's wrong, nobody notices until the numbers are wrong.
- Test against real data. The canonical fixtures are NoodleFan's: Jiangxi pickled radish (sub-recipe + yield loss + scale to an arbitrary weight), Taipei braised pork rice (one pot yields 20 servings), and the supplier quote sheet (one ingredient, five suppliers).
- Write tests so breakage is caught immediately — not to hit a coverage number.

### Migrations

Drizzle. **Forward-compatible only**: add column → backfill → drop column, across three separate releases. No single destructive change.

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

`plan/history.md` is the dated log of every architecture change — what changed, when, why, and what it superseded.

- **Read its top entries before starting any work.** It tells you which docs are current and which are stale. Where this file conflicts with a newer entry there, the newer entry wins.
- **Append an entry whenever you change** the architecture, development stages, principles, tech stack, or these rules. Newest first. Never rewrite old entries; to reverse a decision, add a new entry saying what it supersedes and why.
- Fill in the commit hash once the change is committed.

In six months nobody will remember why — that file is the answer.
