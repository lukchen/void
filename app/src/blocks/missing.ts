// Item 3.31: what keeps a cost from being complete, as data — so the AI
// reads names in the message, and the UI can translate it and link to the
// one page that fixes it.
interface About {
  entityTypeKey: 'ingredient' | 'recipe' | 'dish' | 'option_group' | 'option'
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
  // Item 3.37. A required choice that nobody made, with no default.
  | (About & { kind: 'choice'; entityTypeKey: 'option_group' })
  // An option that replaces something this dish's recipe does not list.
  | (About & { kind: 'swap'; entityTypeKey: 'option' })
  // An option that puts something in, without saying how much.
  | (About & { kind: 'option_amount'; entityTypeKey: 'option' })
  // For what a choice sells at (blocks/pricing.ts), not what it costs.
  | (About & { kind: 'option_price'; entityTypeKey: 'option' })
  | (About & { kind: 'dish_price'; entityTypeKey: 'dish' })

export function describeMissing(missing: MissingCostInput): string {
  switch (missing.kind) {
    case 'quote':
      return `no preferred quote for ${missing.name}`
    case 'conversion':
      return `no conversion from "${missing.fromUnit}" to "${missing.toUnit}" for ${missing.name}`
    case 'recipe':
      return `${missing.name} has no recipe yet`
    case 'choice':
      return `nothing chosen for ${missing.name}, and it has no default`
    case 'swap':
      return `option ${missing.name} replaces something this dish's recipe does not list`
    case 'option_amount':
      return `option ${missing.name} does not say how much it adds`
    case 'option_price':
      return `no price entered for option ${missing.name} (enter 0 if it is free)`
    case 'dish_price':
      return `no price entered for ${missing.name}`
    case 'amount':
      return `the recipe gives no amount for ${missing.name} ("${missing.note}")`
  }
}

export const describeAllMissing = (missing: MissingCostInput[]): string => missing.map(describeMissing).join('; ')
