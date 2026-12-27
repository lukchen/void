import { eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Decimal } from 'decimal.js'
import { z } from 'zod'
import { catalogUnitConversions } from '../db/schema.js'

type Database = NodePgDatabase<Record<string, unknown>>

// Rule 1: money and weight are `numeric`, passed as strings, never through
// `parseFloat`. This is the one shared validator for "a string that is
// actually a decimal number" — every domain block under src/blocks/ that
// takes an amount should reuse it rather than re-deriving the regex.
export const decimalString = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/, 'must be a plain decimal string, e.g. "3.46" (no floats, no scientific notation)')

export const unitConversionInput = z.object({
  fromUnit: z.string().min(1),
  toUnit: z.string().min(1),
  // 1 fromUnit = factor toUnit.
  factor: decimalString,
  // Omit (or null) for a universal conversion. Set to one ingredient's id
  // for a density- or pack-size-based conversion that only holds for it.
  ingredientId: z.string().uuid().optional(),
  description: z.object({ zh: z.string().min(1).optional(), en: z.string().min(1).optional() }).optional(),
})
export type UnitConversionInput = z.infer<typeof unitConversionInput>

export class UnitConversionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnitConversionError'
  }
}

export interface ConversionEdge {
  fromUnit: string
  toUnit: string
  factor: string
  ingredientId: string | null
}

// The domain block itself: walk the graph of registered conversions (both
// directions — registering fromUnit->toUnit also makes toUnit->fromUnit
// available at the reciprocal factor) to find a path from `fromUnit` to
// `toUnit`, multiplying factors along the way with exact decimal
// arithmetic. This is the thing plan.md calls out as too easy to get wrong
// through simple composition — e.g. chaining lb->g->kg should give the
// same answer as a direct lb->kg conversion would, and a reciprocal
// conversion (g->lb from a registered lb->g factor) must not drift through
// float rounding.
//
// Doesn't round the result — rounding is a display/storage decision for
// the caller (e.g. cost aggregation rounding to the cent), not something
// this block should bake in.
//
// This converts a *quantity* (an amount of `fromUnit`) into the equivalent
// amount of `toUnit` — not a *rate* like a price-per-unit. Converting
// "$3.46/lb" into a per-gram price is a different operation (dividing by
// the lb->g factor, not multiplying by it) and is the cost-aggregation
// block's job (item 2.4): it converts a recipe line's quantity into the
// unit its quote is priced in, then multiplies by that quote's price —
// it never converts the price itself. Do not call this on a rate by just
// swapping `fromUnit`/`toUnit`; the arithmetic happens to come out
// numerically identical, but relying on that is exactly the kind of
// cleverness that reads fine until someone swaps the args back.
export function convertUnit(
  amount: string,
  fromUnit: string,
  toUnit: string,
  edges: ConversionEdge[],
  ingredientId: string | null = null,
): string {
  decimalString.parse(amount)

  if (fromUnit === toUnit) return new Decimal(amount).toString()

  const applicable = edges.filter((edge) => edge.ingredientId === null || edge.ingredientId === ingredientId)

  const graph = new Map<string, Map<string, Decimal>>()
  const addEdge = (from: string, to: string, factor: Decimal) => {
    if (!graph.has(from)) graph.set(from, new Map())
    graph.get(from)?.set(to, factor)
  }
  for (const edge of applicable) {
    const factor = new Decimal(edge.factor)
    addEdge(edge.fromUnit, edge.toUnit, factor)
    addEdge(edge.toUnit, edge.fromUnit, new Decimal(1).dividedBy(factor))
  }

  const visited = new Set<string>([fromUnit])
  const queue: Array<{ unit: string; acc: Decimal }> = [{ unit: fromUnit, acc: new Decimal(1) }]
  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) break
    const neighbors = graph.get(current.unit)
    if (!neighbors) continue
    for (const [nextUnit, factor] of neighbors) {
      if (visited.has(nextUnit)) continue
      const acc = current.acc.times(factor)
      if (nextUnit === toUnit) return acc.times(amount).toString()
      visited.add(nextUnit)
      queue.push({ unit: nextUnit, acc })
    }
  }

  const forIngredient = ingredientId ? ` for ingredient ${ingredientId}` : ''
  throw new UnitConversionError(`no conversion path from "${fromUnit}" to "${toUnit}"${forIngredient}`)
}

interface RawConversionRow {
  fromUnit: string
  toUnit: string
  factor: string
  ingredientId: string | null
}

// Loads every conversion registered for the tenant — universal and
// ingredient-specific alike. `convertUnit` does the filtering by
// `ingredientId`, so callers that will look up several conversions in a
// row (e.g. cost aggregation walking a whole recipe tree) can load once
// and reuse the edge list instead of round-tripping per line.
export async function loadConversionEdges(db: Database, tenantId: string): Promise<ConversionEdge[]> {
  const rows: RawConversionRow[] = await db
    .select({
      fromUnit: catalogUnitConversions.fromUnit,
      toUnit: catalogUnitConversions.toUnit,
      factor: catalogUnitConversions.factor,
      ingredientId: catalogUnitConversions.ingredientId,
    })
    .from(catalogUnitConversions)
    .where(eq(catalogUnitConversions.tenantId, tenantId))
  return rows
}

export async function registerUnitConversion(db: Database, tenantId: string, input: UnitConversionInput) {
  const parsed = unitConversionInput.parse(input)
  const [row] = await db
    .insert(catalogUnitConversions)
    .values({
      tenantId,
      fromUnit: parsed.fromUnit,
      toUnit: parsed.toUnit,
      factor: parsed.factor,
      ingredientId: parsed.ingredientId,
      descriptionZh: parsed.description?.zh,
      descriptionEn: parsed.description?.en,
    })
    .returning()
  if (!row) throw new Error('insert returned no row')
  return row
}

// Item 3.20: every business gets these on creation (src/business/service.ts)
// so a recipe can cost out with no setup — exact decimal factors (rule 1),
// one hub unit per category (gram, milliliter, each) rather than every
// pairwise combination; `convertUnit`'s BFS already resolves an indirect
// pair like lb->kg through the shared g hub. fl_oz/cup/qt/gal are US
// customary (128/16/4/1 fl_oz to the gallon), matching the gal<->ml factor
// already used by this project's own test fixtures.
export const STANDARD_UNIT_CONVERSIONS: ReadonlyArray<{
  fromUnit: string
  toUnit: string
  factor: string
  description: { en: string; zh: string }
}> = [
  { fromUnit: 'kg', toUnit: 'g', factor: '1000', description: { en: 'kilogram to gram', zh: '千克换算为克' } },
  { fromUnit: 'lb', toUnit: 'g', factor: '453.59237', description: { en: 'pound to gram', zh: '磅换算为克' } },
  { fromUnit: 'oz', toUnit: 'g', factor: '28.349523125', description: { en: 'ounce to gram', zh: '盎司换算为克' } },
  { fromUnit: 'l', toUnit: 'ml', factor: '1000', description: { en: 'liter to milliliter', zh: '升换算为毫升' } },
  {
    fromUnit: 'fl_oz',
    toUnit: 'ml',
    factor: '29.5735295625',
    description: { en: 'fluid ounce to milliliter', zh: '液量盎司换算为毫升' },
  },
  { fromUnit: 'cup', toUnit: 'ml', factor: '236.5882365', description: { en: 'cup to milliliter', zh: '杯换算为毫升' } },
  { fromUnit: 'qt', toUnit: 'ml', factor: '946.352946', description: { en: 'quart to milliliter', zh: '夸脱换算为毫升' } },
  { fromUnit: 'gal', toUnit: 'ml', factor: '3785.411784', description: { en: 'gallon to milliliter', zh: '加仑换算为毫升' } },
  { fromUnit: 'dozen', toUnit: 'each', factor: '12', description: { en: 'dozen to each', zh: '打换算为个' } },
]

// Registers the standard set above for one tenant. Called once, from
// `createBusinessWithFirstStore`, in the same transaction as every other
// catalog default — never called a second time for the same tenant (the
// unique constraints on `catalog_unit_conversions` would reject the
// duplicates), which is also why the 3.20 backfill migration for
// already-existing businesses is a separate, idempotent SQL statement
// rather than a second call to this function.
//
// One bulk insert, not a loop calling `registerUnitConversion` nine times
// — business creation already makes a couple dozen catalog round trips
// (registerAllEntityTypes), and the test suite runs dozens of files
// against the same Postgres instance in parallel; nine more serial round
// trips per business was enough to push a few tests past their timeout.
export async function registerStandardUnitConversions(db: Database, tenantId: string): Promise<void> {
  await db.insert(catalogUnitConversions).values(
    STANDARD_UNIT_CONVERSIONS.map((conversion) => ({
      tenantId,
      fromUnit: conversion.fromUnit,
      toUnit: conversion.toUnit,
      factor: conversion.factor,
      descriptionZh: conversion.description.zh,
      descriptionEn: conversion.description.en,
    })),
  )
}

// Convenience wrapper for a single conversion: loads this tenant's
// registered conversions and converts. Prefer `loadConversionEdges` +
// `convertUnit` directly when converting more than one amount, to avoid a
// DB round trip per call.
export async function convert(
  db: Database,
  tenantId: string,
  amount: string,
  fromUnit: string,
  toUnit: string,
  ingredientId: string | null = null,
): Promise<string> {
  const edges = await loadConversionEdges(db, tenantId)
  return convertUnit(amount, fromUnit, toUnit, edges, ingredientId)
}

