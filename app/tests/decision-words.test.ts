import { describe, expect, it } from 'vitest'
import { exactMoney, fill, money, numberProblem, shortName } from '../web/src/decisions.js'
import { translate, type TranslationKey } from '../web/src/i18n/translations.js'

const t = (key: TranslationKey) => translate('zh', key)

// Item 3.42: what the owner reads on "Needs your OK".
describe('names in one language', () => {
  it.each([
    ['牛腩 / beef brisket · US Foods', '牛腩 · US Foods', 'beef brisket · US Foods'],
    ['羊汤套餐·全家福+饮料 / Lamb Soup Combo · Deluxe + Drink', '羊汤套餐·全家福+饮料', 'Lamb Soup Combo · Deluxe + Drink'],
    ['羊汤套餐·全家福 / Lamb Combo · Deluxe · 饭团 / Fantuan', '羊汤套餐·全家福 · 饭团', 'Lamb Combo · Deluxe · Fantuan'],
    ['DoorDash', 'DoorDash', 'DoorDash'],
    ['', '', ''],
  ])('%s', (label, zh, en) => {
    expect(shortName(label, 'zh')).toBe(zh)
    expect(shortName(label, 'en')).toBe(en)
  })
})

describe('numbers', () => {
  it('shows a unit price to its last digit, and a total to the cent', () => {
    expect(exactMoney('0.0778000000', '$')).toBe('$0.0778')
    expect(exactMoney('6.0000000000', '$')).toBe('$6.00')
    expect(exactMoney('100', '$')).toBe('$100.00')
    expect(money('5.397', '$')).toBe('$5.40')
  })

  it('accepts 0 (free) and refuses what is not a price', () => {
    expect(numberProblem('0', 'price', t)).toBeNull()
    expect(numberProblem(' 3.50 ', 'price', t)).toBeNull()
    for (const wrong of ['', '-1', '3,50', '1e3', 'abc', '.5', '5.']) expect(numberProblem(wrong, 'price', t), wrong).not.toBeNull()
    expect(numberProblem('100', 'commission_percent', t)).toBeNull()
    expect(numberProblem('101', 'commission_percent', t)).not.toBeNull()
    expect(numberProblem('0.00', 'pack_quantity', t)).not.toBeNull()
  })

  it('fills in a text and leaves what it does not know', () => {
    expect(fill('{n} of {m}', { n: 3 })).toBe('3 of {m}')
  })
})
