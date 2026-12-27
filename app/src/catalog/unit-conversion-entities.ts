import type { Catalog } from './service.js'

// Item 3.20: exposes the unit-conversion and yield-loss catalog tables
// (src/db/catalog-schema.ts) as ordinary entity types, so the existing
// generic create/update/search tool generation and Writer pending/
// provenance machinery (rule 8, rule 9) front them with no bespoke tool
// code — composed from the same mechanism every other entity type uses
// (rule 10), not a new one.
//
// `createRiskTier` is left at its 'auto' default: registering a new
// conversion or yield ratio never needs confirmation (the backlog's
// "creating is auto"). The mutable value field on each (`factor`, `ratio`)
// is `riskTier: 'confirm'` instead — Writer only consults that on an
// *update*, so changing an existing one always waits for a human (rule 8's
// "changing a price... always requires explicit human confirmation" is the
// same shape: a cost input silently drifting is exactly as dangerous as a
// price silently drifting).
export async function registerUnitConversionEntityTypes(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'unit_conversion',
    name: { zh: '单位换算', en: 'unit conversion' },
  })
  await catalog.addField({
    entityTypeKey: 'unit_conversion',
    key: 'from_unit',
    type: 'string',
    required: true,
    name: { zh: '源单位', en: 'from unit' },
  })
  await catalog.addField({
    entityTypeKey: 'unit_conversion',
    key: 'to_unit',
    type: 'string',
    required: true,
    name: { zh: '目标单位', en: 'to unit' },
  })
  await catalog.addField({
    entityTypeKey: 'unit_conversion',
    key: 'factor',
    type: 'number',
    required: true,
    riskTier: 'confirm',
    name: { zh: '换算系数', en: 'factor' },
  })
  // Null for a universal conversion; one ingredient's id for a
  // density/pack-size conversion that only holds for it — see
  // src/blocks/unit-conversion.ts's own comment on `ingredientId`.
  await catalog.addField({
    entityTypeKey: 'unit_conversion',
    key: 'ingredient_id',
    type: 'ref',
    refEntityTypeKey: 'ingredient',
    name: { zh: '原料', en: 'ingredient (leave blank for a universal conversion)' },
  })

  await catalog.registerEntityType({
    key: 'yield_ratio',
    name: { zh: '出成率', en: 'yield ratio' },
  })
  await catalog.addField({
    entityTypeKey: 'yield_ratio',
    key: 'ingredient_id',
    type: 'ref',
    refEntityTypeKey: 'ingredient',
    required: true,
    name: { zh: '原料', en: 'ingredient' },
  })
  await catalog.addField({
    entityTypeKey: 'yield_ratio',
    key: 'ratio',
    type: 'number',
    required: true,
    riskTier: 'confirm',
    name: { zh: '出成率（可用/原料，0-1）', en: 'ratio (usable / raw, 0-1)' },
  })
}
