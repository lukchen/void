import { expect, test } from 'vitest'
import { displayMoney } from '../web/src/money.js'

test('money is shown with two decimals, savings included', () => {
  expect(['0', '1.5', '0.42682', '0.995', '12.345'].map(displayMoney)).toEqual(['0.00', '1.50', '0.43', '1.00', '12.35'])
  expect(['-0.0147', '-0.004', '-1.2'].map(displayMoney)).toEqual(['-0.01', '0.00', '-1.20'])
})
