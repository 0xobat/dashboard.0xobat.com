import { test, expect } from '@playwright/test'
import { monthInitial, monthTickFormatter } from '../../components/reports/cashflow-bars'
import { NARROW_QUERY } from '../../hooks/use-narrow'

test('phone axis labels are one letter per month', () => {
  expect(['2025-11', '2025-12', '2026-01', '2026-05'].map(monthInitial)).toEqual([
    'N',
    'D',
    'J',
    'M',
  ])
})

test('phones get one letter, wider screens keep three letters', () => {
  expect(monthTickFormatter(true)('2026-03')).toBe('M')
  expect(monthTickFormatter(false)('2026-03')).toBe('Mar')
})

test('the phone switch is below 640px, the sm breakpoint', () => {
  expect(NARROW_QUERY).toBe('(max-width: 639px)')
})
