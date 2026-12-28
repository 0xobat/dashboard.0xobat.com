import { test, expect } from '@playwright/test'
import {
  baseAmountConverter,
  convertWithRates,
  fxNotice,
  rateToBase,
} from '../../lib/finance/currency'
import { cashflowByMonth, cashflowTotals } from '../../lib/finance/cashflow'
import { toSavingRows } from '../../lib/finance/saving'

// Made-up month-end rates in CAD per US dollar.
const RATES = {
  USD: [
    { month: '2026-02', rate: 1.5 },
    { month: '2026-03', rate: 1.4 },
  ],
}

test('a USD amount converts to CAD by its account, CAD and unknown accounts stay as they are', () => {
  const toBase = baseAmountConverter(
    [
      { id: 'usd', currency: 'USD' },
      { id: 'cad', currency: 'CAD' },
      { id: 'blank', currency: null },
    ],
    RATES
  )
  expect(toBase('usd', -100)).toBeCloseTo(-140)
  expect(toBase('cad', -100)).toBe(-100)
  expect(toBase('blank', -100)).toBe(-100)
  expect(toBase('missing', -100)).toBe(-100)
  // Prisma hands back Decimals; anything with a numeric string converts.
  expect(toBase('usd', { toString: () => '-50' })).toBeCloseTo(-70)
})

test('cash flow counts a USD purchase at its CAD value, not its native figure', () => {
  const txns = [
    {
      date: new Date('2026-03-02T00:00:00Z'),
      accountId: 'cad',
      amount: 1000,
      categoryId: 'pay',
      isTransfer: false,
      category: { type: 'INCOME' as const },
    },
    {
      date: new Date('2026-03-05T00:00:00Z'),
      accountId: 'usd',
      amount: -100,
      categoryId: 'food',
      isTransfer: false,
      category: { type: 'PERSONAL' as const },
    },
  ]
  const rows = toSavingRows(
    txns,
    new Map([
      ['cad', 'CAD'],
      ['usd', 'USD'],
    ]),
    RATES
  )
  const totals = cashflowTotals(rows)
  expect(totals.income).toBeCloseTo(1000)
  expect(totals.expense).toBeCloseTo(140)
  expect(totals.net).toBeCloseTo(860)
  const [march] = cashflowByMonth(rows)
  expect(march!.expense).toBeCloseTo(140)
})

test('a past month keeps its own rate; today uses the latest', () => {
  expect(rateToBase(RATES, 'USD', '2026-02')).toBe(1.5)
  expect(rateToBase(RATES, 'USD', '2026-03')).toBe(1.4)
  expect(rateToBase(RATES, 'USD')).toBe(1.4)
  // A month with no rate yet uses the last one before it.
  expect(rateToBase(RATES, 'USD', '2026-04')).toBe(1.4)
  // Before the first stored month, the first is the nearest.
  expect(rateToBase(RATES, 'USD', '2016-01')).toBe(1.5)
  expect(rateToBase(RATES, 'CAD', '2026-02')).toBe(1)
  expect(rateToBase(RATES, 'EUR')).toBeNull()

  const toBase = baseAmountConverter([{ id: 'usd', currency: 'USD' }], RATES)
  expect(toBase('usd', -100, new Date('2026-02-10T00:00:00Z'))).toBeCloseTo(-150)
  expect(toBase('usd', -100, '2026-02-10')).toBeCloseTo(-150)
  expect(toBase('usd', -100, '2026-02')).toBeCloseTo(-150)
  expect(convertWithRates(140, 'CAD', 'USD', RATES)).toBeCloseTo(100)
})

test('saving rows convert each transaction at its own month', () => {
  const txn = (day: string) => ({
    date: new Date(`${day}T00:00:00Z`),
    accountId: 'usd',
    amount: -100,
    categoryId: null,
    isTransfer: false,
    category: null,
  })
  const rows = toSavingRows(
    [txn('2026-02-27'), txn('2026-03-01')],
    new Map([['usd', 'USD']]),
    RATES
  )
  expect(rows[0]!.amount).toBeCloseTo(-150)
  expect(rows[1]!.amount).toBeCloseTo(-140)
})

test('a stale or missing rate is said in words, a fresh one is silent', () => {
  expect(fxNotice([{ currency: 'USD', rateDate: '2026-12-24', stale: false }])).toBeNull()
  expect(fxNotice([{ currency: 'USD', rateDate: '2026-12-10', stale: true }])).toBe(
    'USD amounts use the exchange rate from Dec 10, 2026. A newer one could not be loaded.'
  )
  expect(fxNotice([{ currency: 'USD', rateDate: null, stale: true }])).toBe(
    'No exchange rate for USD yet, so its amounts are counted without converting them.'
  )
})
