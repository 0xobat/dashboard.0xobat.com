import { test, expect } from '@playwright/test'
import { keepsPlaidTransactions, startsKeepingTransactions } from '../../lib/plaid/ledger'

test('a Plaid savings account with a savings role keeps its transactions', () => {
  // Plaid links savings with tracksCashflow off (actions/finance/plaid.ts).
  expect(keepsPlaidTransactions({ tracksCashflow: false, role: 'SAVINGS' })).toBe(true)
  expect(keepsPlaidTransactions({ tracksCashflow: false, role: 'INVESTMENT' })).toBe(true)
  expect(keepsPlaidTransactions({ tracksCashflow: true, role: 'SPENDING' })).toBe(true)
  expect(keepsPlaidTransactions({ tracksCashflow: false, role: 'SPENDING' })).toBe(false)
})

test('choosing a savings role on an untracked account asks for its history again', () => {
  const untracked = { tracksCashflow: false, role: 'SPENDING' as const }
  expect(startsKeepingTransactions(untracked, { ...untracked, role: 'SAVINGS' })).toBe(true)
  expect(
    startsKeepingTransactions(
      { tracksCashflow: true, role: 'SPENDING' },
      {
        tracksCashflow: true,
        role: 'SAVINGS',
      }
    )
  ).toBe(false)
  expect(startsKeepingTransactions({ tracksCashflow: false, role: 'SAVINGS' }, untracked)).toBe(
    false
  )
})
