import { test, expect } from '@playwright/test'
import { isOpenInMonth, plaidBalanceForAccount } from '../../lib/finance/account-types'

test('isOpenInMonth: open accounts always count, closed ones up to their closing month', () => {
  expect(isOpenInMonth(null, '2099-01')).toBe(true)
  expect(isOpenInMonth(new Date('2099-03-31T00:00:00Z'), '2099-03')).toBe(true)
  expect(isOpenInMonth(new Date('2099-03-31T00:00:00Z'), '2099-04')).toBe(false)
  expect(isOpenInMonth('2099-03-31', '2099-02')).toBe(true)
})

test('plaidBalanceForAccount: liabilities as the amount owed', () => {
  expect(plaidBalanceForAccount('CASH', 'depository', 12.5)).toBe(12.5)
  expect(plaidBalanceForAccount('CREDIT_CARD', 'credit', 40)).toBe(40)
  expect(plaidBalanceForAccount('DEBT', 'loan', 300)).toBe(300)
  // A line of credit Plaid reports as an investment account with a negative balance.
  expect(plaidBalanceForAccount('DEBT', 'investment', -75.25)).toBe(75.25)
  // Plaid started sending the same line of credit positive (Nov 2026): still owed, not a credit.
  expect(plaidBalanceForAccount('DEBT', 'investment', 515.91)).toBe(515.91)
  expect(plaidBalanceForAccount('DEBT', 'investment', 0)).toBe(0)
  expect(plaidBalanceForAccount('INVESTMENT', 'investment', -5)).toBe(-5)
})
