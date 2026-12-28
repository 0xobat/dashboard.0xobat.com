import { test, expect } from '@playwright/test'
import {
  findCutoverEcho,
  inCutoverEchoWindow,
  matchCutoverEchoes,
  sameMerchant,
} from '../../lib/plaid/cutover'
import { isPendingMonarchRow } from '../../lib/import/pipeline'

// Made-up dates, merchants and amounts.
const cutover = new Date('2099-03-10T00:00:00Z')
const imported = [
  { id: 'i1', date: '2099-03-10', amount: '-42.00', descriptions: ['PIZZA PLACE TORONTO ON', ''] },
]
const plaid = (date: string, amount: string, name = 'Pizza Place') => ({
  date,
  amount,
  descriptions: [name, name.toUpperCase()],
})

test('window: the five days after the cutover, not the cutover day itself', () => {
  expect(inCutoverEchoWindow('2099-03-10', cutover)).toBe(false)
  expect(inCutoverEchoWindow('2099-03-11', cutover)).toBe(true)
  expect(inCutoverEchoWindow('2099-03-15', cutover)).toBe(true)
  expect(inCutoverEchoWindow('2099-03-16', cutover)).toBe(false)
  expect(inCutoverEchoWindow('2099-03-11', null)).toBe(false)
})

test('echo: same merchant and amount, imported row up to three days earlier', () => {
  expect(findCutoverEcho(plaid('2099-03-11', '-42.00'), cutover, imported)).toBe('i1')
  expect(findCutoverEcho(plaid('2099-03-13', '-42.00'), cutover, imported)).toBe('i1')
  // Four days apart: a separate charge.
  expect(findCutoverEcho(plaid('2099-03-14', '-42.00'), cutover, imported)).toBeNull()
  // Different amount.
  expect(findCutoverEcho(plaid('2099-03-11', '-42.01'), cutover, imported)).toBeNull()
  // Outside the window, even with a match.
  expect(
    findCutoverEcho(plaid('2099-03-20', '-5.00'), cutover, [
      { id: 'i2', date: '2099-03-19', amount: '-5.00', descriptions: ['Pizza Place'] },
    ])
  ).toBeNull()
  // No cutover, no imported ledger to echo.
  expect(findCutoverEcho(plaid('2099-03-11', '-42.00'), null, imported)).toBeNull()
})

test('echo: a different merchant with the same amount is a separate charge', () => {
  const fives = [
    { id: 'i5', date: '2099-03-10', amount: '-5.00', descriptions: ['BEAN COFFEE BAR'] },
  ]
  expect(findCutoverEcho(plaid('2099-03-11', '-5.00', 'Corner Bakery'), cutover, fives)).toBeNull()
  expect(findCutoverEcho(plaid('2099-03-11', '-5.00', 'Bean Coffee'), cutover, fives)).toBe('i5')
  // Generic card words alone do not tie two merchants together.
  expect(sameMerchant(['POS PURCHASE 1234'], ['Pos purchase 5678'])).toBe(false)
})

test('echo: the imported row must be on or before the cutover and the Plaid date', () => {
  const later = [{ id: 'i6', date: '2099-03-12', amount: '-42.00', descriptions: ['Pizza Place'] }]
  expect(findCutoverEcho(plaid('2099-03-13', '-42.00'), cutover, later)).toBeNull()
})

test('echoes pair one for one: two equal charges keep the second', () => {
  const rows = [
    { id: 'p1', ...plaid('2099-03-11', '-42.00') },
    { id: 'p2', ...plaid('2099-03-12', '-42.00') },
  ]
  expect([...matchCutoverEchoes(rows, cutover, imported)]).toEqual(['p1'])
  const used = new Set(['i1'])
  expect(findCutoverEcho(plaid('2099-03-12', '-42.00'), cutover, imported, used)).toBeNull()
})

test('pending Monarch rows are not imported; other sources are unaffected', () => {
  expect(isPendingMonarchRow('monarch', { pending: true })).toBe(true)
  expect(isPendingMonarchRow('monarch', { pending: false })).toBe(false)
  expect(isPendingMonarchRow('amex', { pending: true })).toBe(false)
})
