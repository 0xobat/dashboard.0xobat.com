import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { formatSignedAmount } from '../../components/ui/amount'

test('a negative total keeps its minus sign, a positive one stays plain', () => {
  expect(formatSignedAmount(-200)).toBe('−$200.00')
  expect(formatSignedAmount(200)).toBe('$200.00')
  expect(formatSignedAmount(0)).toBe('$0.00')
  expect(formatSignedAmount(Number.NaN)).toBe('$0.00')
  // Leftovers of adding cents as floats are zero, not minus zero.
  expect(formatSignedAmount(-1e-12)).toBe('$0.00')
})

test('an overdrawn group total and the chart label show their signs', () => {
  const tracker = readFileSync('components/finance/net-worth-tracker.tsx', 'utf8')
  expect(tracker).toContain('formatSignedAmount(group.total)')
  expect(tracker).not.toMatch(/[^d]formatAmount\(group\.total\)/)
  const chart = readFileSync('components/finance/net-worth-chart.tsx', 'utf8')
  // Both ends keep their sign (inside balanceText, which masks them while balances are hidden).
  expect(chart).toContain('balanceText(formatSignedAmount(first))')
  expect(chart).toContain('balanceText(formatSignedAmount(last))')
})

test('Reports keeps the sign of a month whose refunds outweigh its spending', () => {
  const page = readFileSync('app/reports/page.tsx', 'utf8')
  const fn = page.slice(page.indexOf('function expensesOf'), page.indexOf('function chartMonths'))
  expect(fn).not.toContain('Math.abs')
})
