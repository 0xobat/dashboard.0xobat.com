import { test, expect } from '@playwright/test'
import { isCalendarDay } from '../../lib/finance/calendar-day'
import {
  BulkFilter,
  GoalPatchBody,
  SpendingQuery,
  TransactionsQuery,
} from '../../lib/finance/api-schemas'
import { validateGoalInput } from '../../lib/finance/goal-progress'
import { decodeCursor } from '../../lib/finance/api-shape'

test('only days that exist on the calendar pass', () => {
  for (const d of ['2026-01-01', '2026-02-28', '2028-02-29', '2026-12-31']) {
    expect(isCalendarDay(d)).toBe(true)
  }
  for (const d of [
    '2026-02-30',
    '2026-02-29',
    '2026-04-31',
    '2026-13-01',
    '2026-00-10',
    '2026-1-1',
    '',
  ]) {
    expect(isCalendarDay(d)).toBe(false)
  }
})

test('every API day field refuses an impossible date instead of rolling it over', () => {
  expect(GoalPatchBody.safeParse({ targetDate: '2026-02-30' }).success).toBe(false)
  expect(GoalPatchBody.safeParse({ targetDate: '2026-02-28' }).success).toBe(true)
  expect(TransactionsQuery.safeParse({ from: '2026-02-01', to: '2026-02-31' }).success).toBe(false)
  expect(SpendingQuery.safeParse({ from: '2026-04-31', to: '2026-05-01' }).success).toBe(false)
  expect(BulkFilter.safeParse({ from: '2026-06-31', to: '2026-07-01' }).success).toBe(false)
})

test('the goal form and the list cursor use the same calendar check', () => {
  const goal = { title: 'Fund', kind: 'CUSTOM' as const, targetValue: null, accountIds: [] }
  expect(validateGoalInput({ ...goal, targetDate: '2026-02-30' })).toBe('Pick a valid date')
  expect(validateGoalInput({ ...goal, targetDate: '2026-02-28' })).toBeNull()
  const cursor = (day: string) => Buffer.from(JSON.stringify([day, 't1'])).toString('base64url')
  expect(decodeCursor(cursor('2026-02-30'))).toBeNull()
  expect(decodeCursor(cursor('2026-02-28'))).toEqual({ date: '2026-02-28', id: 't1' })
})
