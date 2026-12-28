import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  baseAmountOf,
  dayFigure,
  ledgerTotals,
  type TotalsRow,
} from '../../lib/finance/ledger-totals'

const row = (
  amount: number,
  categoryType: TotalsRow['categoryType'],
  counts = true
): TotalsRow => ({
  amount,
  categoryType,
  counts,
})

test('a refund lowers spending and is never income', () => {
  expect(ledgerTotals([row(-100, 'PERSONAL'), row(40, 'PERSONAL')])).toEqual({
    spending: 60,
    income: 0,
  })
})

test('income is the signed sum of income categories', () => {
  expect(ledgerTotals([row(4000, 'INCOME'), row(-150, 'INCOME'), row(-1000, 'FIXED')])).toEqual({
    spending: 1000,
    income: 3850,
  })
})

test('investments, transfers and hidden rows are left out, as in Reports', () => {
  expect(
    ledgerTotals([
      row(-500, 'INVESTMENT'),
      row(-300, 'TRANSFER'),
      row(-200, 'PERSONAL', false),
      row(-90, null, false),
    ])
  ).toEqual({ spending: 0, income: 0 })
})

test('uncategorised rows count by sign, as in Reports', () => {
  expect(ledgerTotals([row(75, null), row(-25, undefined), row(-10, 'PERSONAL')])).toEqual({
    spending: 35,
    income: 75,
  })
})

test('refunds larger than spending leave spending negative', () => {
  expect(ledgerTotals([row(-20, 'PERSONAL'), row(50, 'PERSONAL')]).spending).toBe(-30)
})

test('a day heading shows spending, then income, then refunds that outweigh purchases', () => {
  expect(dayFigure({ spending: 25, income: 100 })).toEqual({ kind: 'spending', value: 25 })
  expect(dayFigure({ spending: 0, income: 100 })).toEqual({ kind: 'in', value: 100 })
  // A $40 refund with no purchases: money back, not a blank heading.
  expect(dayFigure(ledgerTotals([row(40, 'PERSONAL')]))).toEqual({ kind: 'in', value: 40 })
  // An income reversal keeps its sign.
  expect(dayFigure({ spending: 0, income: -150 })).toEqual({ kind: 'in', value: -150 })
  expect(dayFigure({ spending: 0, income: 0 })).toBeNull()
})

test('page and day totals add a US purchase at its CAD value', () => {
  // US$1,000 at a made-up 1.39.
  const us = { amount: '-1000', baseAmount: -1390 }
  const cad = { amount: -10, baseAmount: -10 }
  const ledgerRow = (t: { amount: unknown; baseAmount?: number }) => ({
    amount: baseAmountOf(t),
    categoryType: 'PERSONAL' as const,
    counts: true,
  })
  expect(ledgerTotals([ledgerRow(us), ledgerRow(cad)]).spending).toBe(1400)
  // Not a number, or no conversion: never NaN in a total.
  expect(baseAmountOf({ amount: '-5' })).toBe(-5)
  expect(baseAmountOf({ amount: 'x' })).toBe(0)

  const list = readFileSync('components/finance/transaction-list.tsx', 'utf8')
  const fn = list.slice(list.indexOf('function totalsOf'), list.indexOf('function needsCategory'))
  expect(fn).toContain('amount: baseAmountOf(t)')
  const rowAmount = list.slice(
    list.indexOf('function RowAmount'),
    list.indexOf('function PhoneRow')
  )
  expect(rowAmount.match(/currency=\{currency\}/g)).toHaveLength(2)
})
