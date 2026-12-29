// Item 3.52: one query-count ceiling per covered endpoint, in one file so
// raising one is a one-line, reviewable change. Each pair is [small-scale
// budget, large-scale budget] — large is checked against roughly 10x the
// data, so a budget far under 10x the small one is what "doesn't grow
// with the data" looks like; a budget near or above 10x would let a real
// per-row regression hide inside the growth allowance.
//
// Raising a number here belongs in the same PR as whatever made it
// necessary, with the reason in the PR description (CLAUDE.md's testing
// rule for item 3.52).
export interface Budget {
  small: number
  large: number
}

export const BUDGETS: Record<string, Budget> = {
  // Home. 3.50 took this from 1839 to 335 queries on the real 48-dish
  // tenant. This fixture's 20/200 dishes measure ~176/~1553 — roughly
  // linear in dish count (not the pre-3.50 shape, which scaled with
  // dishes × shared reference rows) — budgeted with ~25% headroom above
  // that measured shape, so a real regression still fails loudly.
  getNeededAttention: { small: 220, large: 1900 },
  // Needs-your-OK's price table. 3.50 took this from 4270 to 474 on the
  // real 58-row tenant; this fixture's own pending-row counts (58/580)
  // measure ~184/~1528.
  reviewFirstPrices: { small: 230, large: 1900 },
  // One dish's own cost, costed 5 times with one shared cache.
  dishCostBatch: { small: 65, large: 75 },
  // One dish's full option list (several option groups, several options
  // each), a single-dish page — budgeted flat, not scaled by catalog size.
  listDishOptions: { small: 60, large: 60 },
  // search_dish and search_ingredient over the whole catalog.
  searchDish: { small: 10, large: 10 },
  searchIngredient: { small: 10, large: 10 },
  getImportFiles: { small: 10, large: 10 },
  salesSummary: { small: 10, large: 10 },
  // create_records / batch_update, 300 rows, one entity type.
  createRecords300: { small: 20, large: 20 },
  batchUpdate300: { small: 20, large: 20 },
  // Approving 200 pending changes, one at a time (decideEach's own shape) —
  // this is the one budget expected to scale with how many are approved,
  // not with catalog size, so it only has a large-fixture number. Measures
  // ~600 today, about 400 of them Catalog.getEntityType re-reading the
  // same couple of entity types' metadata once per approval — a known,
  // accepted gap (see the test's own comment for why it isn't fixed here).
  approve200: { small: 700, large: 700 },
}
