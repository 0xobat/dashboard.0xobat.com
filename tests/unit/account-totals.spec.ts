import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { balanceTotals, sumSnapshotsInBase, toBase } from '../../lib/finance/account-totals'

test('snapshot totals add converted balances, not raw ones', () => {
  // A 100 CAD account and a 100 USD account converted at a made-up 1.4.
  const snapshots = [
    { balance: 100, baseBalance: 100, account: { type: 'CASH' as const } },
    { balance: 100, baseBalance: 140, account: { type: 'CASH' as const } },
    { balance: 50, baseBalance: 50, account: { type: 'INVESTMENT' as const } },
  ]
  expect(sumSnapshotsInBase(snapshots, ['CASH'])).toBe(240)
  expect(sumSnapshotsInBase(snapshots, ['CASH', 'INVESTMENT'])).toBe(290)
})

test('live balances convert with the account base rate', () => {
  expect(toBase(100, 1.4)).toBeCloseTo(140)
  expect(toBase(100, 1)).toBe(100)
})

test('a missing rate leaves the amount as-is, like convertWithRates', () => {
  expect(toBase(100, undefined)).toBe(100)
  expect(toBase(100, Number.NaN)).toBe(100)
})

test('the balance editor totals add a US balance at its CAD value', () => {
  expect(
    balanceTotals([
      { type: 'CASH', balance: 10000, baseRate: 1.4 },
      { type: 'CASH', balance: 500, baseRate: 1 },
      { type: 'CREDIT_CARD', balance: 100, baseRate: 1.4 },
    ])
  ).toEqual({ assets: 14500, debts: 140 })
  const editor = readFileSync('components/finance/balance-editor.tsx', 'utf8')
  expect(editor).toContain('balanceTotals(')
  // A locked balance shows in the account's own currency.
  expect(editor).toMatch(/<Amount value=\{saved\[account\.id\]!\} currency=\{account\.currency\}/)
})
