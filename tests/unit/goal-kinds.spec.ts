import { test, expect } from '@playwright/test'
import { goalCurrent, paceDay, paceNeeded } from '../../lib/finance/goal-kinds'

const TORONTO = 'America/Toronto'

const sources = { linkedBalances: 1200, netWorth: 50000, latestManual: 7 }

test('current value follows the goal kind', () => {
  expect(goalCurrent({ kind: 'SAVINGS' }, sources)).toBe(1200)
  expect(goalCurrent({ kind: 'NET_WORTH' }, sources)).toBe(50000)
  expect(goalCurrent({ kind: 'CUSTOM' }, sources)).toBe(7)
  expect(goalCurrent({ kind: 'REVENUE' }, sources)).toBeNull()
  expect(goalCurrent({ kind: 'CUSTOM' }, { ...sources, latestManual: null })).toBeNull()
})

const today = new Date('2026-01-15T00:00:00Z')

test('pace needed spreads the gap over the months left', () => {
  expect(
    paceNeeded({ target: 7000, current: 1000, targetDate: new Date('2026-07-15T00:00:00Z'), today })
  ).toEqual({ perMonth: 1000, months: 6 })
})

test('a reached target needs nothing more per month', () => {
  expect(
    paceNeeded({
      target: 1000,
      current: 1500,
      targetDate: new Date('2026-07-15T00:00:00Z'),
      today,
    })!.perMonth
  ).toBe(0)
})

test('no target date or a past target date gives null', () => {
  expect(paceNeeded({ target: 1000, current: 0, targetDate: null, today })).toBeNull()
  expect(
    paceNeeded({ target: 1000, current: 0, targetDate: new Date('2026-01-01T00:00:00Z'), today })
  ).toBeNull()
  expect(paceNeeded({ target: 1000, current: 0, targetDate: today, today })).toBeNull()
})

test('the pace stays until the target day begins in Toronto', () => {
  const targetDate = new Date('2026-12-31T00:00:00Z')
  // 7:30 pm on Dec 30 in Toronto: already Dec 31 in UTC.
  const evening = paceDay(new Date('2026-12-31T00:30:00Z'), TORONTO)
  expect(evening.toISOString()).toBe('2026-12-30T00:00:00.000Z')
  expect(paceNeeded({ target: 1000, current: 800, targetDate, today: evening })).not.toBeNull()
})
