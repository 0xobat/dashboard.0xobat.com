import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import {
  DUPLICATE_FLAG,
  donateCategories,
  fingerprint,
  flagDuplicates,
  pairTransfers,
  type AccountKind,
} from '../../../lib/import/pipeline'

// Synthetic accounts and amounts only.
const d = (v: string) => new Prisma.Decimal(v)
const row = (accountId: string, date: string, amount: string) => ({
  accountId,
  date,
  amount: d(amount),
})

test('fingerprint ignores description case, punctuation and spacing but not amount or account', () => {
  const a = fingerprint(
    { date: '2025-03-01', amount: d('-12.5'), description: 'Sample  Shop, Ltd' },
    'acc-1'
  )
  const b = fingerprint(
    { date: '2025-03-01', amount: d('-12.50'), description: 'sample shop ltd' },
    'acc-1'
  )
  const c = fingerprint(
    { date: '2025-03-01', amount: d('-12.51'), description: 'sample shop ltd' },
    'acc-1'
  )
  const e = fingerprint(
    { date: '2025-03-01', amount: d('-12.50'), description: 'sample shop ltd' },
    'acc-2'
  )
  expect(a).toBe(b)
  expect(a).not.toBe(c)
  expect(a).not.toBe(e)
})

test('second row with the same fingerprint is flagged, never dropped', () => {
  const rows = [
    { fingerprint: 'x', reviewFlags: [] as string[] },
    { fingerprint: 'y', reviewFlags: [] as string[] },
    { fingerprint: 'x', reviewFlags: [] as string[] },
  ]
  const out = flagDuplicates(rows)
  expect(out).toHaveLength(3)
  expect(out.map((r) => r.reviewFlags)).toEqual([[], [], [DUPLICATE_FLAG]])
})

test('different running balances prove two same-fingerprint rows are separate', () => {
  const out = flagDuplicates([
    { fingerprint: 'x', reviewFlags: [], runningBalance: d('100') },
    { fingerprint: 'x', reviewFlags: [], runningBalance: d('90') },
    { fingerprint: 'x', reviewFlags: [], runningBalance: d('90') },
  ])
  expect(out.map((r) => r.reviewFlags)).toEqual([[], [], [DUPLICATE_FLAG]])
})

const kinds = new Map<string, AccountKind>([
  ['cash-a', 'cash'],
  ['cash-b', 'cash'],
  ['card', 'card'],
  ['invest', 'investment'],
])

test('cash to cash is Transfer, cash to investment is Investments, card payment is Credit Card Payment', () => {
  const rows = [
    row('cash-a', '2025-05-01', '-100'),
    row('cash-b', '2025-05-02', '100'),
    row('cash-a', '2025-05-03', '-250'),
    row('invest', '2025-05-05', '250'),
    row('cash-b', '2025-05-10', '-75.5'),
    row('card', '2025-05-11', '75.5'),
  ]
  const pairs = pairTransfers(rows, kinds)
  expect(pairs.map((p) => p?.kind ?? null)).toEqual([
    'TRANSFER',
    'TRANSFER',
    'INVESTMENTS',
    'INVESTMENTS',
    'CREDIT_CARD_PAYMENT',
    'CREDIT_CARD_PAYMENT',
  ])
  expect(pairs[0]!.partner).toBe(1)
  expect(pairs[5]!.partner).toBe(4)
})

test('money out of an investment account into cash is Transfer', () => {
  const pairs = pairTransfers(
    [row('invest', '2025-06-01', '-40'), row('cash-a', '2025-06-01', '40')],
    kinds
  )
  expect(pairs.map((p) => p?.kind)).toEqual(['TRANSFER', 'TRANSFER'])
})

test('no pair beyond 3 days, within one account, between investments, or for a card purchase', () => {
  const rows = [
    row('cash-a', '2025-07-01', '-60'),
    row('cash-b', '2025-07-05', '60'), // 4 days
    row('cash-a', '2025-07-10', '-20'),
    row('cash-a', '2025-07-10', '20'), // same account
    row('card', '2025-07-12', '-30'), // purchase
    row('cash-a', '2025-07-12', '30'),
    row('invest', '2025-07-15', '-9'),
    row('invest', '2025-07-15', '9'),
    row('unknown', '2025-07-20', '-5'), // not an own account
    row('cash-a', '2025-07-20', '5'),
  ]
  expect(pairTransfers(rows, kinds).every((p) => p === null)).toBe(true)
})

test('closest dates pair first and each row pairs once', () => {
  const rows = [
    row('cash-a', '2025-08-01', '-10'),
    row('cash-b', '2025-08-03', '10'),
    row('cash-b', '2025-08-01', '10'),
  ]
  const pairs = pairTransfers(rows, kinds)
  expect(pairs[0]!.partner).toBe(2)
  expect(pairs[1]).toBeNull()
})

test('donor: same account and amount within 2 days, one to one, closest first', () => {
  const bank = [
    row('cash-a', '2025-09-10', '-15'),
    row('cash-a', '2025-09-11', '-15'),
    row('cash-a', '2025-09-20', '-8'),
    row('cash-b', '2025-09-10', '-15'),
  ]
  const monarch = [
    row('cash-a', '2025-09-11', '-15'),
    row('cash-a', '2025-09-23', '-8'), // 3 days away
  ]
  expect(donateCategories(bank, monarch)).toEqual([null, 0, null, null])
})

test('donor: one Monarch account spanning an old and a new bank account donates per row', () => {
  const bank = [
    row('old', '2025-09-01', '0.50'),
    row('old', '2025-09-30', '-40'),
    row('new', '2025-09-30', '40'),
    row('new', '2025-10-01', '0.20'),
  ]
  // Monarch keeps both under one account, mapped to the old one.
  const monarch = [
    row('old', '2025-09-01', '0.50'),
    row('old', '2025-09-30', '-40'),
    row('old', '2025-09-30', '40'),
    row('old', '2025-10-01', '0.20'),
  ]
  expect(donateCategories(bank, monarch)).toEqual([0, 1, null, null])
  const siblings = new Map([['old', ['old', 'new']]])
  expect(donateCategories(bank, monarch, 2, siblings)).toEqual([0, 1, 2, 3])
})
