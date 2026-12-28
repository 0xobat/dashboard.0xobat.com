import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import {
  alignToMonarchIds,
  chainWealthsimple,
  compareExpenseMonths,
  monthRange,
  coverageGaps,
  uncoveredAccounts,
  type FidelityInput,
} from '../../../lib/import/checks'
import type { ParsedRow } from '../../../lib/import/parsers/types'

// Synthetic balances only.
const d = (v: string) => new Prisma.Decimal(v)
const r = (date: string, amount: string, balance: string): ParsedRow => ({
  sourceKey: 'X1',
  date,
  amount: d(amount),
  description: 'sample',
  originalDescription: 'sample',
  pending: false,
  runningBalance: d(balance),
})

test('statements that close and chain pass; a step between months is a break', () => {
  const ok = chainWealthsimple([
    {
      accountNumber: 'X1',
      displayName: 'Sample',
      month: '2025-01',
      rows: [r('2025-01-05', '10', '110')],
    },
    {
      accountNumber: 'X1',
      displayName: 'Sample',
      month: '2025-03',
      rows: [r('2025-03-02', '-5', '105')],
    },
  ])[0]!
  expect(ok.ok).toBe(true)
  expect(ok.missingMonths).toEqual(['2025-02'])

  const broken = chainWealthsimple([
    {
      accountNumber: 'X1',
      displayName: 'Sample',
      month: '2025-01',
      rows: [r('2025-01-05', '10', '110')],
    },
    {
      accountNumber: 'X1',
      displayName: 'Sample',
      month: '2025-02',
      rows: [r('2025-02-02', '-5', '125')],
    },
  ])[0]!
  expect(broken.ok).toBe(false)
  expect(broken.breaks[0]!.opening.minus(broken.breaks[0]!.closing).toString()).toBe('20')
})

test('expense months compare row by row on the Monarch id', () => {
  const base = { description: 'sample', category: 'Shop' }
  const theirs = [
    { ...base, date: '2025-01-03', amount: d('-10'), externalId: 'a', isExpense: true },
    { ...base, date: '2025-01-04', amount: d('-5'), externalId: 'b', isExpense: true },
  ]
  const ours = [
    { ...base, date: '2025-01-03', amount: d('-10'), externalId: 'a', isExpense: true },
    {
      ...base,
      date: '2025-01-04',
      amount: d('-5'),
      externalId: 'b',
      isExpense: false,
      category: null,
    },
  ]
  const [month] = compareExpenseMonths(ours, theirs, ['2025-01'])
  expect(month!.ours.toString()).toBe('-10')
  expect(month!.theirs.toString()).toBe('-15')
  expect(month!.differences.map((x) => x.amount.toString())).toEqual(['-5'])
})

test('month range spans a year end', () => {
  expect(monthRange('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
})

const fi = (date: string, amount: string, externalId: string, isExpense = true): FidelityInput => ({
  date,
  amount: d(amount),
  description: 'sample',
  externalId,
  category: isExpense ? 'Groceries' : null,
  isExpense,
})

test('bank rows pair to Monarch rows by amount and date, so Amex totals compare', () => {
  const ours = [fi('2025-01-03', '-20', 'bank-1'), fi('2025-01-10', '-7', 'bank-2')]
  const theirs = [fi('2025-01-04', '-20', 'm-1'), fi('2025-01-10', '-7', 'm-2', false)]
  const aligned = alignToMonarchIds(ours, theirs)
  expect(aligned.map((r) => r.externalId)).toEqual(['m-1', 'm-2'])
  const [month] = compareExpenseMonths(aligned, theirs, ['2025-01'])
  expect(month!.ours.toString()).toBe('-27')
  expect(month!.theirs.toString()).toBe('-20')
  // The one real difference: an expense here, not one in Monarch.
  expect(month!.differences.map((x) => x.amount.toString())).toEqual(['-7'])

  // Without pairing every bank row would count as missing from Monarch.
  const [raw] = compareExpenseMonths(ours, theirs, ['2025-01'])
  expect(raw!.differences).toHaveLength(3)
})

test('a bank row with no Monarch match keeps its own id', () => {
  const aligned = alignToMonarchIds(
    [fi('2025-01-03', '-20', 'bank-1')],
    [fi('2025-01-09', '-20', 'm-1')]
  )
  expect(aligned[0]!.externalId).toBe('bank-1')
})

test('accounts with imported history but nothing staged now are uncovered', () => {
  expect(uncoveredAccounts(['a', 'b', 'b', 'c'], ['a', 'c', 'd'])).toEqual(['b'])
  expect(uncoveredAccounts(['a'], ['a'])).toEqual([])
  expect(uncoveredAccounts([], [])).toEqual([])
})

test('coverageGaps names the months a new export would lose', () => {
  const days = (accountId: string, ...dates: string[]) => dates.map((date) => ({ accountId, date }))
  const before = days('a', '2025-01-03', '2025-02-10', '2025-03-10', '2025-03-30')
  // A missing file in the middle, and an export that starts later or stops sooner.
  expect(coverageGaps(before, days('a', '2025-01-03', '2025-03-30'))).toEqual([
    { accountId: 'a', months: ['2025-02'] },
  ])
  expect(coverageGaps(before, days('a', '2025-02-10', '2025-03-30'))).toEqual([
    { accountId: 'a', months: ['2025-01'] },
  ])
  expect(coverageGaps(before, days('a', '2025-01-03', '2025-02-10', '2025-03-12'))).toEqual([
    { accountId: 'a', months: ['2025-03'] },
  ])
  // Another source may date the same row a few days apart.
  expect(
    coverageGaps(before, days('a', '2025-01-05', '2025-02-10', '2025-03-10', '2025-03-28'))
  ).toEqual([])
  // Days after --until are meant to go; an account with no rows at all is uncoveredAccounts' job.
  expect(coverageGaps(before, days('a', '2025-01-03', '2025-02-10'), '2025-02-28')).toEqual([])
  expect(coverageGaps(before, [])).toEqual([])
})
