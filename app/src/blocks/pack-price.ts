import { Decimal } from 'decimal.js'
import { decimalString } from './unit-conversion.js'

export class PackPriceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PackPriceError'
  }
}

// Item 3.35: "50 lb, $8.51" -> 0.1702 per lb. The one place that division
// happens (rule 5), and exact decimals only (rule 1).
export function pricePerUnitFromPack(packPrice: string, packQuantity: string): string {
  const quantity = new Decimal(decimalString.parse(packQuantity))
  if (!quantity.gt(0)) throw new PackPriceError(`pack_quantity must be greater than 0, got "${packQuantity}"`)
  return new Decimal(decimalString.parse(packPrice)).dividedBy(quantity).toString()
}

const PACK_FIELDS = ['pack_price', 'pack_quantity'] as const
export const QUOTE_PRICE_FIELDS = [...PACK_FIELDS, 'price_per_unit']

// A quote that says what the pack costs gets its per-unit price from that,
// never from a second, separately typed number. `current` is the stored
// row on an update.
export function deriveQuotePrice(patch: Record<string, unknown>, current: Record<string, unknown> = {}): Record<string, unknown> {
  if (!QUOTE_PRICE_FIELDS.some((key) => key in patch)) return patch
  const [packPrice, packQuantity] = PACK_FIELDS.map((key) => (key in patch ? patch[key] : current[key]))
  if (typeof packPrice !== 'string' || typeof packQuantity !== 'string') return patch

  const calculated = pricePerUnitFromPack(packPrice, packQuantity)
  const given = patch.price_per_unit
  if (typeof given === 'string') {
    // Next to the pack it was read with, "0.17" for 0.1702 is the same
    // price, rounded; "0.71" is a mistake. On its own it is someone
    // changing the price, so nothing may be rounded away silently.
    const withPack = PACK_FIELDS.some((key) => key in patch)
    const decimals = given.split('.')[1]?.length ?? 0
    const expected = withPack ? new Decimal(calculated).toDecimalPlaces(decimals) : new Decimal(calculated)
    if (!expected.equals(given)) {
      throw new PackPriceError(
        `price_per_unit ${given} does not match the pack: ${packPrice} for ${packQuantity} is ${calculated} per unit. Change pack_price instead; price_per_unit is calculated from it.`,
      )
    }
  }
  return { ...patch, price_per_unit: calculated }
}
