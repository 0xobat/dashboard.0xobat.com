import { expect, test } from '@playwright/test'
import {
  computeGoalProgress,
  goalFormPreviewCurrent,
  sumAccountBalances,
} from '../../lib/finance/goal-progress'

const TORONTO = 'America/Toronto'

const NOW = new Date('2026-08-03T12:00:00Z')
const DUE = new Date('2026-12-31T00:00:00Z')

const goal = (over: Partial<Parameters<typeof computeGoalProgress>[0]> = {}) => ({
  targetValue: 100,
  targetDate: DUE,
  status: 'NOT_STARTED' as const,
  ...over,
})

test('liabilities subtract from the sum', () => {
  const total = sumAccountBalances([
    { balance: 1000, type: 'CASH' },
    { balance: 400, type: 'CREDIT_CARD' },
    { balance: 100, type: 'DEBT' },
  ])
  expect(total).toBe(500)
})

test('an empty account set sums to zero, not NaN', () => {
  expect(sumAccountBalances([])).toBe(0)
})

test('ABANDONED is never overridden by progress', () => {
  const r = computeGoalProgress(goal({ status: 'ABANDONED' }), 100, NOW, TORONTO)
  expect(r.status).toBe('ABANDONED')
})

test('reaching the target reads COMPLETED', () => {
  expect(computeGoalProgress(goal(), 100, NOW, TORONTO).status).toBe('COMPLETED')
})

test('past the due date and short of target reads MISSED', () => {
  const r = computeGoalProgress(
    goal({ targetDate: new Date('2026-06-30T00:00:00Z') }),
    50,
    NOW,
    TORONTO
  )
  expect(r.status).toBe('MISSED')
  expect(r.isOverdue).toBe(true)
})

test('meeting the target after the due date still reads COMPLETED', () => {
  const r = computeGoalProgress(
    goal({ targetDate: new Date('2026-06-30T00:00:00Z') }),
    120,
    NOW,
    TORONTO
  )
  expect(r.status).toBe('COMPLETED')
  expect(r.isOverdue).toBe(false)
})

test('any progress below target reads IN_PROGRESS', () => {
  expect(computeGoalProgress(goal(), 42, NOW, TORONTO).status).toBe('IN_PROGRESS')
})

test('zero progress reads NOT_STARTED', () => {
  const r = computeGoalProgress(goal(), 0, NOW, TORONTO)
  expect(r.status).toBe('NOT_STARTED')
  expect(r.pct).toBe(0)
})

test('the due date itself is not yet overdue', () => {
  const r = computeGoalProgress(goal({ targetDate: NOW }), 10, NOW, TORONTO)
  expect(r.isOverdue).toBe(false)
  expect(r.status).toBe('IN_PROGRESS')
})

test('a goal is overdue only once its target day is over in Toronto', () => {
  const target = { targetValue: 1000, targetDate: DUE }
  const at = (iso: string) => computeGoalProgress(goal(target), 800, new Date(iso), TORONTO)
  // 7:30 pm on Dec 30 in Toronto: already Dec 31 in UTC.
  expect(at('2026-12-31T00:30:00Z').status).toBe('IN_PROGRESS')
  // 11:30 pm on Dec 31 in Toronto: already Jan 1 in UTC.
  expect(at('2027-01-01T04:30:00Z').isOverdue).toBe(false)
  // 12:30 am on Jan 1 in Toronto.
  expect(at('2027-01-01T05:30:00Z').status).toBe('MISSED')
})

test('a non-positive target is unanswerable rather than complete', () => {
  const r = computeGoalProgress(goal({ targetValue: 0 }), 500, NOW, TORONTO)
  expect(r.pct).toBeNull()
  expect(r.remaining).toBeNull()
  expect(r.status).toBe('NOT_STARTED')
})

test('exceeding the target clamps the bar and floors the remainder', () => {
  const r = computeGoalProgress(goal(), 250, NOW, TORONTO)
  expect(r.pct).toBe(100)
  expect(r.remaining).toBe(0)
})

test('negative current clamps the bar at zero', () => {
  const r = computeGoalProgress(goal(), -300, NOW, TORONTO)
  expect(r.pct).toBe(0)
  expect(r.remaining).toBe(400)
})

test('a null target is unanswerable', () => {
  const r = computeGoalProgress(goal({ targetValue: null }), 500, NOW, TORONTO)
  expect(r.target).toBeNull()
  expect(r.pct).toBeNull()
  expect(r.remaining).toBeNull()
  expect(r.status).toBe('NOT_STARTED')
  expect(r.status).not.toBe('COMPLETED')
})

test('ABANDONED still wins over an unanswerable target', () => {
  const r = computeGoalProgress(goal({ targetValue: null, status: 'ABANDONED' }), 0, NOW, TORONTO)
  expect(r.status).toBe('ABANDONED')
})

test('the goal form previews revenue pace against the selected period', () => {
  const revenue = {
    period: 'month' as const,
    thisMonth: 10,
    yearToDate: 900,
    takenAt: null,
    ageHours: null,
    stale: false,
  }
  const monthly = { kind: 'REVENUE' as const, current: 10, revenue }
  // Switched from per month to per year: year to date, not this month's figure.
  expect(goalFormPreviewCurrent(monthly, { kind: 'REVENUE', revenuePeriod: 'year' })).toBe(900)
  expect(goalFormPreviewCurrent(monthly, { kind: 'REVENUE' })).toBe(900)
  // A monthly target starts again each month: no pace to a date.
  expect(goalFormPreviewCurrent(monthly, { kind: 'REVENUE', revenuePeriod: 'month' })).toBeNull()
  // No snapshot figure: no pace.
  expect(
    goalFormPreviewCurrent(
      { ...monthly, revenue: { ...revenue, yearToDate: null } },
      { kind: 'REVENUE', revenuePeriod: 'year' }
    )
  ).toBeNull()
  // Other kinds use the goal's value, and only when the kind is unchanged.
  const savings = { kind: 'SAVINGS' as const, current: 50, revenue: null }
  expect(goalFormPreviewCurrent(savings, { kind: 'SAVINGS' })).toBe(50)
  expect(goalFormPreviewCurrent(savings, { kind: 'CUSTOM' })).toBeNull()
  expect(goalFormPreviewCurrent(null, { kind: 'SAVINGS' })).toBeNull()
})
