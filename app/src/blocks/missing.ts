// Item 3.31: what stops a cost from being computed, as data — so the AI
// reads names in the message, and the UI can translate it and link to the
// one page that fixes it.
export type MissingCostInput =
  | { kind: 'quote'; entityTypeKey: 'ingredient'; id: string; name: string }
  | { kind: 'conversion'; entityTypeKey: 'ingredient' | 'recipe'; id: string; name: string; fromUnit: string; toUnit: string }

export function describeMissing(missing: MissingCostInput): string {
  return missing.kind === 'quote'
    ? `no preferred quote for ${missing.name}`
    : `no conversion from "${missing.fromUnit}" to "${missing.toUnit}" for ${missing.name}`
}
