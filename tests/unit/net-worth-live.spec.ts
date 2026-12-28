import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  comparableMonthEnds,
  liveNetWorth,
  lastMonthEndBefore,
  netWorthChange,
  withTodayPoint,
} from '../../lib/finance/net-worth-live'

const cash = (id: string, live: number | null, baseRate = 1, recordedBalance?: number) => ({
  id,
  type: 'CASH' as const,
  baseRate,
  recordedBalance,
  plaidAccounts: live == null ? [] : [{ balanceCurrent: live, type: 'depository' }],
})
const card = (id: string, live: number) => ({
  id,
  type: 'CREDIT_CARD' as const,
  baseRate: 1,
  plaidAccounts: [{ balanceCurrent: live, type: 'credit' }],
})

test('the headline is the sum of live balances, the same sum as the group totals', () => {
  // The latest month-end said 900 in cash; today the bank says 1,000.
  const nw = liveNetWorth([cash('a', 1000, 1, 900), card('c', 250)])
  expect(nw.total).toBe(750)
  expect(nw.assets).toBe(1000)
  expect(nw.liabilities).toBe(250)
  expect(nw.byType.CASH).toBe(1000)
  expect(nw.byType.CREDIT_CARD).toBe(250)
})

test('a manual account counts its latest recorded balance; foreign balances convert', () => {
  const nw = liveNetWorth([cash('m', null, 1, 300), cash('usd', 100, 1.4)])
  expect(nw.total).toBeCloseTo(440)
})

test('no balance anywhere reads as no answer, never zero', () => {
  expect(liveNetWorth([cash('m', null)]).total).toBeNull()
  expect(liveNetWorth([]).total).toBeNull()
})

const history = [
  { month: '2026-11', total: 5000 }, // a current-month snapshot, not a month-end yet
  { month: '2026-10', total: 4000 },
  { month: '2026-09', total: 3500 },
]

test('the chart keeps finished month-ends and appends a today point', () => {
  const series = withTodayPoint(history, { month: '2026-11', total: 6000 })
  expect(series).toEqual([
    { month: '2026-11', total: 6000, today: true },
    { month: '2026-10', total: 4000 },
    { month: '2026-09', total: 3500 },
  ])
  // No live total: month-ends only.
  expect(withTodayPoint(history, { month: '2026-11', total: null })).toEqual(history.slice(1))
})

test('the change compares today with the last finished month-end', () => {
  expect(lastMonthEndBefore(history, '2026-11')).toEqual({ month: '2026-10', total: 4000 })
  expect(lastMonthEndBefore(history.slice(0, 1), '2026-11')).toBeNull()
  expect(netWorthChange(6000, { month: '2026-10', total: 4000 })).toEqual({
    month: '2026-10',
    previousTotal: 4000,
    amount: 2000,
    pct: 50,
  })
  expect(netWorthChange(6000, { month: '2026-10', total: 0 })?.pct).toBeNull()
  expect(netWorthChange(null, { month: '2026-10', total: 4000 })).toBeNull()
  expect(netWorthChange(6000, null)).toBeNull()
})

test('only the last finished month-end is filled in with balances not entered yet', () => {
  const snap = (type: 'CASH' | 'CREDIT_CARD', baseBalance: number) => ({
    baseBalance,
    account: { type },
  })
  const missing = [snap('CASH', 20000), snap('CREDIT_CARD', 500)]
  const month = (m: string) => ({
    month: m,
    total: 5000,
    snapshots: [snap('CASH', 5000)],
    carried: missing,
  })
  const filled = comparableMonthEnds(['2027-01', '2026-12', '2026-11'].map(month), '2027-01')
  expect(filled.map((h) => [h.month, h.total])).toEqual([
    ['2027-01', 5000],
    ['2026-12', 24500],
    ['2026-11', 5000],
  ])
  // The group and filter totals on Accounts read the same rows.
  expect(filled[1]!.snapshots).toHaveLength(3)
  expect(filled[2]!.snapshots).toHaveLength(1)
  expect(comparableMonthEnds([], '2027-01')).toEqual([])
})

test('every net worth change uses the filled-in month-end', () => {
  for (const file of [
    'lib/finance/net-worth.ts',
    'app/api/finance/net-worth/route.ts',
    'components/dashboard/net-worth-widget.tsx',
    'components/finance/net-worth-tracker.tsx',
  ]) {
    expect(readFileSync(file, 'utf8'), file).toContain('comparableMonthEnds(history')
  }
})
