import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { PLAID_CONNECT_QUERY_KEYS } from '../../lib/plaid/connect-queries'
import {
  BALANCE_KEYS,
  CASHFLOW_KEY,
  PERSONAL_RUNWAY_KEY,
  SAVING_INVESTING_KEY,
  WEEKLY_ALLOWANCE_KEY,
  TRANSACTION_KEYS,
  invalidateBalances,
  invalidateLedger,
  invalidateTransactions,
} from '../../hooks/report-queries'

test('transaction changes invalidate the cash flow, saving, runway and weekly allowance panels too', () => {
  const keys: unknown[] = []
  invalidateTransactions({ invalidateQueries: (f) => keys.push(f.queryKey[0]) })
  expect(keys).toEqual(
    expect.arrayContaining([
      'cashflow-summary',
      'category-breakdown',
      CASHFLOW_KEY,
      SAVING_INVESTING_KEY,
      PERSONAL_RUNWAY_KEY,
      WEEKLY_ALLOWANCE_KEY,
    ])
  )
})

const invalidated = (run: (client: Parameters<typeof invalidateTransactions>[0]) => void) => {
  const keys: unknown[] = []
  run({ invalidateQueries: (f) => keys.push(f.queryKey[0]) })
  return keys
}

test('moving a row refreshes every screen built from transactions', () => {
  expect(invalidated(invalidateTransactions)).toEqual(
    expect.arrayContaining([
      'transactions',
      'uncategorized-count',
      'budget',
      'goals',
      'recurring',
      'savings-rate',
      'monthly-review',
    ])
  )
})

test('a bank connection refreshes everything a transaction change does', () => {
  const roots = PLAID_CONNECT_QUERY_KEYS.map(([k]) => k)
  expect(roots).toEqual(expect.arrayContaining([...TRANSACTION_KEYS, ...BALANCE_KEYS]))
})

test('saving month-end balances refreshes goals, net worth, runway and the review', () => {
  expect(invalidated(invalidateBalances)).toEqual(
    expect.arrayContaining(['accounts', 'nw-history', 'goals', 'personal-runway', 'monthly-review'])
  )
  const marking = readFileSync('hooks/use-monthly-review.ts', 'utf8')
  expect(marking.slice(marking.indexOf('function useMarkReviewed'))).toContain(
    'invalidateBalances('
  )
  for (const file of [
    'components/finance/balance-editor.tsx',
    'components/review/review-steps.tsx',
  ]) {
    expect(readFileSync(file, 'utf8'), file).toContain('invalidateBalances(')
  }
})

test('a settings change refreshes the pickers and every figure', () => {
  expect(invalidated(invalidateLedger)).toEqual(
    expect.arrayContaining(['categories', 'accounts', ...TRANSACTION_KEYS, ...BALANCE_KEYS])
  )
  for (const page of ['categories', 'accounts', 'rules', 'import']) {
    expect(readFileSync(`app/settings/${page}/page.tsx`, 'utf8'), page).toContain(
      'invalidateLedger('
    )
  }
})
