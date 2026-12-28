import { test, expect } from '@playwright/test'
import {
  balanceLock,
  groupSnapshotMonths,
  balancePrefill,
  isPlaidFillableMonth,
  monthInZone,
  previousMonth,
  zeroedBalances,
} from '../../lib/finance/snapshot-months'

const TORONTO = 'America/Toronto'

test('a reviewed month is locked; an unreviewed month is editable however old it is', () => {
  expect(balanceLock('2026-10', '2026-11', true)).toBe('reviewed')
  expect(balanceLock('2025-03', '2026-11', false)).toBeNull()
  expect(balanceLock('2026-11', '2026-11', false)).toBeNull()
})

test('future and malformed months are never editable', () => {
  expect(balanceLock('2026-12', '2026-11', false)).toBe('future')
  expect(balanceLock('nope', '2026-11', false)).toBe('invalid')
})

test('Plaid can only fill this month or the one that just closed, including across a year', () => {
  expect(isPlaidFillableMonth('2026-11', '2026-11')).toBe(true)
  expect(isPlaidFillableMonth('2026-10', '2026-11')).toBe(true)
  expect(isPlaidFillableMonth('2026-09', '2026-11')).toBe(false)
  expect(previousMonth('2027-01')).toBe('2026-12')
  expect(isPlaidFillableMonth('2026-12', '2027-01')).toBe(true)
})

test('a saved non-zero balance turning zero is flagged; new zeros and unchanged rows are not', () => {
  const saved = { a: 1200, b: 0, c: 50 }
  const next = { a: 0, b: 0, c: 50, d: 0 }
  expect(zeroedBalances(saved, next)).toEqual(['a'])
})

test('the server reads the month in Toronto, so the first evening of a month is still the old one in UTC terms', () => {
  // 1 Dec 2026 02:00 UTC is still 30 Nov in Toronto.
  expect(monthInZone(new Date('2026-12-01T02:00:00Z'), TORONTO)).toBe('2026-11')
  expect(monthInZone(new Date('2026-12-01T12:00:00Z'), TORONTO)).toBe('2026-12')
})

test('only an editable this-month with nothing saved pre-fills from Plaid', () => {
  expect(balancePrefill('2026-11', '2026-11', true, false)).toBe('plaid')
  // The month that just ended is filled by its close, not by today's balances.
  expect(balancePrefill('2026-10', '2026-11', true, false)).toBe('blank')
  // An older unreviewed month never takes today's balances.
  expect(balancePrefill('2026-08', '2026-11', true, false)).toBe('blank')
  // A locked month with no history shows nothing, not live balances.
  expect(balancePrefill('2026-10', '2026-11', false, false)).toBe('blank')
  expect(balancePrefill('2026-08', '2026-11', false, true)).toBe('saved')
})

test('the current month stays editable even when a review row says it is reviewed', () => {
  expect(balanceLock('2026-11', '2026-11', true)).toBeNull()
})

test('history keeps whole months: the oldest month is never cut short', () => {
  const open = { closedAt: null }
  const snaps = [
    ...['a', 'b', 'c'].map((id) => ({ id, month: '2026-11', account: open })),
    ...['a', 'b', 'c'].map((id) => ({ id, month: '2026-10', account: open })),
    ...['a', 'b', 'c'].map((id) => ({ id, month: '2026-09', account: open })),
  ]
  const two = groupSnapshotMonths(snaps, 2)
  expect(two.map(([m]) => m)).toEqual(['2026-11', '2026-10'])
  expect(two.map(([, s]) => s.length)).toEqual([3, 3])
  expect(groupSnapshotMonths(snaps).map(([m]) => m)).toEqual(['2026-11', '2026-10', '2026-09'])
})

test('history leaves out a closed account after the month it closed', () => {
  const snaps = [
    { month: '2026-10', account: { closedAt: '2026-09-30' } },
    { month: '2026-09', account: { closedAt: '2026-09-30' } },
  ]
  expect(groupSnapshotMonths(snaps).map(([m, s]) => [m, s.length])).toEqual([['2026-09', 1]])
})
