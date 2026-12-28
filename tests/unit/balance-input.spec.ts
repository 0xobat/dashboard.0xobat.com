import { test, expect } from '@playwright/test'
import {
  flipBalanceSign,
  isBalanceDraft,
  parseBalanceInput,
  plaidPrefillBalance,
} from '../../lib/finance/snapshot-months'

test('a credit card or loan pre-fills with what Plaid says is owed, unflipped', () => {
  expect(plaidPrefillBalance('CREDIT_CARD', [{ type: 'credit', balanceCurrent: 250 }])).toBe(250)
  expect(plaidPrefillBalance('DEBT', [{ type: 'loan', balanceCurrent: '1000.5' }])).toBe(1000.5)
})

test('a liability Plaid files under another type is flipped to the amount owed', () => {
  // A line of credit Plaid reports as an investment account with a negative balance.
  expect(plaidPrefillBalance('DEBT', [{ type: 'investment', balanceCurrent: -400 }])).toBe(400)
  expect(plaidPrefillBalance('CREDIT_CARD', [{ type: null, balanceCurrent: -75 }])).toBe(75)
})

test('assets keep their sign, including an overdrawn chequing account', () => {
  expect(plaidPrefillBalance('CASH', [{ type: 'depository', balanceCurrent: -20 }])).toBe(-20)
  expect(plaidPrefillBalance('INVESTMENT', [{ type: 'investment', balanceCurrent: 300 }])).toBe(300)
})

test('several Plaid accounts on one account are flipped first, then summed', () => {
  expect(
    plaidPrefillBalance('DEBT', [
      { type: 'investment', balanceCurrent: -100 },
      { type: 'loan', balanceCurrent: 50 },
    ])
  ).toBe(150)
  expect(
    plaidPrefillBalance('CASH', [
      { type: 'depository', balanceCurrent: 0.1 },
      { type: 'depository', balanceCurrent: 0.2 },
    ])
  ).toBe(0.3)
})

test('nothing usable from Plaid leaves the box empty rather than $0', () => {
  expect(plaidPrefillBalance('CASH', [])).toBeNull()
  expect(plaidPrefillBalance('CASH', [{ type: 'depository', balanceCurrent: null }])).toBeNull()
  expect(plaidPrefillBalance('CASH', [{ type: 'depository', balanceCurrent: 'abc' }])).toBeNull()
})

test('typing allows digits, one point and a leading minus, nothing else', () => {
  for (const ok of ['', '-', '.', '-.', '12', '-12', '12.', '-12.34', '.5'])
    expect(isBalanceDraft(ok), ok).toBe(true)
  for (const bad of ['1-', '--1', '1.2.3', '+5', '1,000', 'abc', '$5', ' 5', '1e3'])
    expect(isBalanceDraft(bad), bad).toBe(false)
})

test('saving reads complete numbers, leaves empty boxes out, and refuses partial ones', () => {
  expect(parseBalanceInput('')).toBeNull()
  expect(parseBalanceInput('-45.5')).toBe(-45.5)
  expect(parseBalanceInput('12.')).toBe(12)
  expect(parseBalanceInput('.5')).toBe(0.5)
  expect(parseBalanceInput('0')).toBe(0)
  expect(Object.is(parseBalanceInput('-0'), 0)).toBe(true)
  for (const bad of ['-', '.', '-.', '1.2.3', 'abc', '1e3'])
    expect(parseBalanceInput(bad), bad).toBe('invalid')
})

test('a minus zero is a plain zero, so the zero confirm still catches it', () => {
  expect(parseBalanceInput('-0.00')).toBe(0)
})

test('the sign button adds or removes the minus and keeps the digits', () => {
  expect(flipBalanceSign('')).toBe('-')
  expect(flipBalanceSign('-')).toBe('')
  expect(flipBalanceSign('12.5')).toBe('-12.5')
  expect(flipBalanceSign('-12.5')).toBe('12.5')
  for (const v of ['', '0', '12.', '.5', '-3'])
    expect(isBalanceDraft(flipBalanceSign(v)), v).toBe(true)
})
