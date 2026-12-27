// Item 3.31: what keeps a cost from being complete, as data — so the AI
// reads names in the message, and the UI can translate it and link to the
// one page that fixes it.
interface About {
  entityTypeKey: 'ingredient' | 'recipe' | 'dish'
  id: string
  name: string
}

export type MissingCostInput =
  | (About & { kind: 'quote'; entityTypeKey: 'ingredient' })
  | (About & { kind: 'conversion'; fromUnit: string; toUnit: string })
  // Item 3.34: the recipe itself gives no amount. `note` is what it says.
  | (About & { kind: 'amount'; note: string })
  // Item 3.36: a dish with neither a recipe nor an ingredient yet.
  | (About & { kind: 'recipe'; entityTypeKey: 'dish' })

export function describeMissing(missing: MissingCostInput): string {
  switch (missing.kind) {
    case 'quote':
      return `no preferred quote for ${missing.name}`
    case 'conversion':
      return `no conversion from "${missing.fromUnit}" to "${missing.toUnit}" for ${missing.name}`
    case 'recipe':
      return `${missing.name} has no recipe yet`
    case 'amount':
      return `the recipe gives no amount for ${missing.name} ("${missing.note}")`
  }
}

export const describeAllMissing = (missing: MissingCostInput[]): string => missing.map(describeMissing).join('; ')
