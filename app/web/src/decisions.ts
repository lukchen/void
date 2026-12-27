import type { Decision, RecentDecision } from '../../src/writer/decisions.js'
import type { Locale, TranslationKey } from './i18n/translations.js'
import { displayMoney } from './money.js'

type Translate = (key: TranslationKey) => string

// '{n} 个售价' with n = 3 -> '3 个售价'.
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole))
}

// The server names a row in every language it has, and a row that belongs
// to others by all of theirs ("牛腩 / beef brisket · US Foods"); the owner
// reads one. A name can have a "·" of its own: "羊汤套餐·全家福 / Lamb Soup
// Combo · Deluxe" is one name, which the other language shows.
export function shortName(label: string, locale: Locale): string {
  const parts = label.split(' · ')
  const shown: string[] = []
  for (let i = 0; i < parts.length; i += 1) {
    const [first, second, ...more] = parts[i]!.split(' / ')
    if (second === undefined || more.length > 0) {
      shown.push(parts[i]!)
      continue
    }
    const rest: string[] = []
    for (let own = first!.split('·').length - 1; own > 0 && parts[i + 1] !== undefined && !parts[i + 1]!.includes(' / '); own -= 1) rest.push(parts[++i]!)
    shown.push(locale === 'zh' ? first! : [second, ...rest].join(' · '))
  }
  return shown.join(' · ')
}

// Sentences after each other: with a space, or none in Chinese.
export function sentences(parts: Array<string | false | undefined>, locale: Locale): string {
  return parts.filter(Boolean).join(locale === 'zh' ? '' : ' ')
}

export function list(names: string[], locale: Locale): string {
  return names.join(locale === 'zh' ? '、' : ', ')
}

const PRICE_TYPES = new Set(['dish_price', 'option_price', 'dish'])

type Words = { t: Translate; typeName: (entityTypeKey: string) => string }

// What there is to decide, in the owner's words.
export function decisionTitle(decision: Pick<Decision, 'kind' | 'entityTypeKey' | 'operation' | 'count' | 'estimated' | 'optionPrices'>, { t, typeName }: Words): string {
  const n = decision.count
  if (decision.kind === 'first_prices') {
    if (decision.optionPrices === 0) return fill(t('ok.title.dishPrices'), { n })
    return fill(t(decision.optionPrices === n ? 'ok.title.optionPrices' : 'ok.title.prices'), { n })
  }
  if (decision.entityTypeKey === 'quote' && decision.operation === 'create') return fill(t(decision.estimated ? 'ok.title.estimates' : 'ok.title.quotes'), { n })
  if (decision.entityTypeKey === 'channel_fee') return fill(t('ok.title.fees'), { n })
  return fill(t(decision.operation === 'create' ? 'ok.title.new' : 'ok.title.changed'), { n, type: typeName(decision.entityTypeKey) })
}

// The same for what was decided, where only the kinds are known.
export function recentTitle(recent: RecentDecision, name: string | undefined, { t, typeName }: Words): string {
  const { count: n, entityTypeKeys: keys } = recent
  if (n === 1 && name) return `${name} · ${typeName(keys[0]!)}`
  if (keys.every((key) => PRICE_TYPES.has(key))) return fill(t(keys.includes('option_price') ? 'ok.title.prices' : 'ok.title.dishPrices'), { n })
  if (keys.length > 1) return fill(t('ok.title.mixed'), { n })
  if (keys[0] === 'quote') return fill(t('ok.title.quotes'), { n })
  if (keys[0] === 'channel_fee') return fill(t('ok.title.fees'), { n })
  return `${typeName(keys[0]!)} × ${n}`
}

const plain = (value: string) => (value.includes('.') ? value.replace(/\.?0+$/, '') : value)

export function currencySymbol(currency: string, locale: Locale): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((part) => part.type === 'currency')?.value ?? currency
  } catch {
    // Not a currency code: shown as it was entered.
    return `${currency} `
  }
}

// To the cent, for a menu price or a total.
export function money(value: string, symbol: string): string {
  const shown = displayMoney(value)
  return shown.startsWith('-') ? `-${symbol}${shown.slice(1)}` : `${symbol}${shown}`
}

// At least two decimals and never rounded: $0.0778 an egg is not $0.08.
export function exactMoney(value: string, symbol: string): string {
  return `${symbol}${twoDecimals(value)}`
}
export function twoDecimals(value: string): string {
  const [whole, fraction = ''] = plain(value).split('.')
  return `${whole}.${fraction.padEnd(2, '0')}`
}
export const percent = (value: string) => `${plain(value)}%`

const UNITS: ReadonlySet<string> = new Set(['lb', 'oz', 'g', 'kg', 'ml', 'l', 'gal', 'each', 'serving'])
export function unitName(unit: string, t: Translate): string {
  return UNITS.has(unit) ? t(`unit.${unit}` as TranslationKey) : unit
}

const NUMBER = /^\d+(\.\d+)?$/
// What is wrong with a number typed in, if anything. 0 is a price: free.
export function numberProblem(value: string, field: string, t: Translate): string | null {
  if (!NUMBER.test(value.trim())) return t('ok.number.invalid')
  if (field === 'commission_percent' && Number(value) > 100) return t('ok.number.percent')
  if (field === 'pack_quantity' && /^[0.]+$/.test(value.trim())) return t('ok.number.zero')
  return null
}

