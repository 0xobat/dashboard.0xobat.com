import { test, expect } from '@playwright/test'
import { completeMonthsBefore, savingsRateFrom, type LedgerRow } from '../../lib/finance/runway'

const TORONTO = 'America/Toronto'

const row = (date: string, amount: number, categoryType: LedgerRow['categoryType']): LedgerRow => ({
  date: new Date(`${date}T00:00:00Z`),
  amount,
  categoryType,
})

test('the current month is never in the window', () => {
  expect(completeMonthsBefore(new Date('2026-11-18T12:00:00Z'), 3, TORONTO)).toEqual([
    '2026-10',
    '2026-09',
    '2026-08',
  ])
})

test('the window crosses a year boundary', () => {
  expect(completeMonthsBefore(new Date('2026-01-05T00:00:00Z'), 2, TORONTO)).toEqual([
    '2025-12',
    '2025-11',
  ])
})

test('savings rate counts investing as saved', () => {
  const rows = [
    row('2026-10-01', 4000, 'INCOME'),
    row('2026-10-02', -1000, 'FIXED'),
    row('2026-10-03', -1000, 'PERSONAL'),
    row('2026-10-04', -1500, 'INVESTMENT'),
  ]
  expect(savingsRateFrom(rows, ['2026-10'])).toEqual({
    rate: 50,
    months: 1,
    from: '2026-10',
    to: '2026-10',
  })
})

test('savings rate spans the months that have data', () => {
  const rows = [
    row('2026-10-01', 2000, 'INCOME'),
    row('2026-10-02', -500, 'FIXED'),
    row('2026-08-01', 2000, 'INCOME'),
    row('2026-08-02', -1500, 'PERSONAL'),
  ]
  expect(savingsRateFrom(rows, ['2026-10', '2026-09', '2026-08'])).toEqual({
    rate: 50,
    months: 2,
    from: '2026-08',
    to: '2026-10',
  })
})

test('no income yields a null rate', () => {
  const rows = [row('2026-10-02', -500, 'FIXED')]
  expect(savingsRateFrom(rows, ['2026-10']).rate).toBeNull()
})

test('no rows at all yields the empty result', () => {
  expect(savingsRateFrom([], ['2026-10'])).toEqual({ rate: null, months: 0, from: null, to: null })
})

test('savings rate counts uncategorised rows by sign, as Reports cash flow does', () => {
  const rows = [
    row('2026-10-01', 2000, 'INCOME'),
    row('2026-10-02', -500, null),
    row('2026-10-03', 500, null),
  ]
  // (2500 − 500) ÷ 2500
  expect(savingsRateFrom(rows, ['2026-10']).rate).toBeCloseTo(80)
})
