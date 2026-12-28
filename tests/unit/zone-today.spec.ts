import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { paceFor } from '../../lib/finance/budget'
import { completeMonthsBefore } from '../../lib/finance/runway'
import { periodRange } from '../../lib/finance/report-period'

const TORONTO = 'America/Toronto'

// "This month" and "today" are Toronto's on every screen. 8 pm on Dec 31 in
// Toronto is already January 1 in UTC.
const newYearsEve = new Date('2027-01-01T01:00:00Z')

test('Reports periods end on the Toronto day', () => {
  expect(periodRange('this', newYearsEve, TORONTO)).toEqual({
    from: '2026-12-01',
    to: '2026-12-31',
  })
  expect(periodRange('last', newYearsEve, TORONTO)).toEqual({
    from: '2026-11-01',
    to: '2026-11-30',
  })
  expect(periodRange('3m', newYearsEve, TORONTO)).toEqual({ from: '2026-09-01', to: '2026-11-30' })
  expect(periodRange('6m', newYearsEve, TORONTO)).toEqual({ from: '2026-06-01', to: '2026-11-30' })
  expect(periodRange('ytd', newYearsEve, TORONTO)).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  // January looks back into the year before.
  const january = new Date('2027-01-15T12:00:00Z')
  expect(periodRange('last', january, TORONTO)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  expect(periodRange('3m', january, TORONTO)).toEqual({ from: '2026-10-01', to: '2026-12-31' })
})

test('runway and savings rate do not count December as complete on its last evening', () => {
  expect(completeMonthsBefore(newYearsEve, 3, TORONTO)).toEqual(['2026-11', '2026-10', '2026-09'])
})

test('budget pace keeps the Toronto day in the evening', () => {
  const evening = new Date('2026-04-15T01:00:00Z') // 9 pm on April 14
  expect(
    paceFor({ budget: 3000, spent: 1450, today: evening, month: '2026-04', timeZone: TORONTO })
  ).toEqual({
    expected: 1400,
    status: 'ahead',
  })
  expect(
    paceFor({ budget: 3100, spent: 0, today: newYearsEve, month: '2026-12', timeZone: TORONTO })
      .expected
  ).toBe(3100)
})

test('the report loaders take this month from Toronto, never from UTC', () => {
  for (const file of [
    'lib/finance/cashflow-report.ts',
    'actions/finance/saving.ts',
    'actions/finance/recurring.ts',
    'app/api/finance/cash-flow/route.ts',
    'app/reports/page.tsx',
    'components/reports/cashflow-bars.tsx',
    'hooks/use-finance-reports.ts',
  ]) {
    const src = readFileSync(file, 'utf8')
    expect(src, file).not.toMatch(/monthOf\((new Date\(\)|now)\)/)
    expect(src, file).not.toMatch(/new Date\(\)\.toISOString\(\)/)
    expect(src, file).toMatch(/(monthInZone|dayInZone)\(/)
  }
})
