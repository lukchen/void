// Rule 8, verbatim: "changing a price, changing allergens, or pushing to
// a delivery platform always requires explicit human confirmation" —
// every one of these is already confirm-tier (that's the only way it
// ends up pending at all), but this is a stricter rule on top: it can
// never be approved as part of a bulk selection, only one at a time.
// Fixed here, not catalog data, for the same reason writer/service.ts's
// IMMUTABLE_ENTITY_TYPES is: rule 8 names these as kernel-level
// guardrails a catalog customization shouldn't be able to loosen.
//
// This has no dependency beyond plain TS on purpose: the web shell
// imports it directly (PendingPage.tsx) so the "bulk-ineligible" check
// it shows in the UI can never disagree with the one the Writer itself
// enforces (writer/service.ts) — importing writer/service.ts itself
// into the browser bundle would drag in drizzle/pg along with it.
//
// "Pushing to a delivery platform" has no entity type yet — nothing in
// this codebase pushes to one today (rule 12's scope is still read-only
// exports) — so there's nothing to check for it here until that exists.
//
// Item 3.33's one exception: a *first* price, where none was in force, can
// be approved together with others — but only from the price table
// (blocks/price-review.ts, POST /change-records/bulk-approve-first-prices),
// which shows them side by side, asks for an explicit confirmation, and
// checks again that nothing is being replaced. The general bulk selection still never takes
// a price, which is what this function answers.
export function requiresIndividualConfirmation(entityTypeKey: string, patch: Record<string, unknown>): boolean {
  // `dish_price` (item 3.7) is append-only — a price change there *is*
  // a new row, so every create of one counts, not just an update.
  if (entityTypeKey === 'dish_price' || entityTypeKey === 'option_price') return true
  // Allergens stated on a dish (item 3.36) are allergens too, and
  // `dish.price` (a plain mutable column, unlike dish_price) is the
  // other place a price lives.
  if (entityTypeKey === 'dish' && ('price' in patch || 'stated_allergens' in patch)) return true
  if (entityTypeKey === 'ingredient' && 'allergens' in patch) return true
  return false
}
