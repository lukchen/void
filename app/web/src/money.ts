// Two decimals for reading; the exact value is untouched (rule 1 — text
// in, text out, no float arithmetic).
export function displayMoney(value: string): string {
  // What an option saves is negative (item 3.37).
  if (value.startsWith('-')) {
    const amount = displayMoney(value.slice(1))
    return amount === '0.00' ? amount : `-${amount}`
  }
  const [whole, fraction = ''] = value.split('.')
  if (fraction.length <= 2) return `${whole}.${fraction.padEnd(2, '0')}`
  const roundedUp = fraction[2]! >= '5'
  const cents = BigInt(whole! + fraction.slice(0, 2)) + (roundedUp ? 1n : 0n)
  const digits = cents.toString().padStart(3, '0')
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`
}
