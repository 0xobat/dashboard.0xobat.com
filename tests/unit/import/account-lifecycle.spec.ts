import { test, expect } from '@playwright/test'
import {
  accountLifecycle,
  closedWealthsimpleAccounts,
  monarchSiblings,
  type MappingEntry,
} from '../../../lib/import/accounts'
import type { SourceKeyInfo } from '../../../lib/import/sources'

// Made-up keys and names.
const entry = (
  source: MappingEntry['source'],
  key: string,
  accountId: string | null,
  displayName = key
): MappingEntry => ({
  source,
  key,
  displayName,
  accountId,
  accountName: accountId,
  method: 'alias',
})

const key = (k: string, kind: SourceKeyInfo['kind'] = 'cash'): SourceKeyInfo => ({
  source: 'wealthsimple',
  key: k,
  displayName: k,
  accountNumber: k,
  institution: 'wealthsimple',
  kind,
  balanceOnly: false,
})

test('lifecycle: closed keys close their own account; open and debt accounts listed', () => {
  const mapping = [
    entry('wealthsimple', 'OPEN1', 'acc-open'),
    entry('wealthsimple', 'GONE1', 'acc-gone'),
    entry('monarch', 'gone', 'acc-gone'),
    entry('wealthsimple', 'LOC1', 'acc-loc'),
  ]
  const got = accountLifecycle(
    mapping,
    [key('OPEN1'), key('GONE1'), key('LOC1', 'debt')],
    [{ accountNumber: 'GONE1', closedAt: '2099-03-31' }],
    new Set(['OPEN1', 'LOC1'])
  )
  expect(got.close).toEqual([{ accountId: 'acc-gone', key: 'GONE1', closedAt: '2099-03-31' }])
  expect(got.open).toEqual(['acc-open', 'acc-loc'])
  expect(got.debt).toEqual(['acc-loc'])
  expect(got.conflated).toEqual([])
})

test('lifecycle: a closed key sharing an account with an open key is reported, not closed', () => {
  const mapping = [
    entry('wealthsimple', 'OPEN1', 'shared'),
    entry('wealthsimple', 'GONE1', 'shared'),
  ]
  const got = accountLifecycle(
    mapping,
    [key('OPEN1'), key('GONE1')],
    [{ accountNumber: 'GONE1', closedAt: '2099-03-31' }],
    new Set(['OPEN1'])
  )
  expect(got.close).toEqual([])
  expect(got.conflated).toEqual([
    { accountId: 'shared', closedKey: 'GONE1', openKeys: ['wealthsimple|OPEN1'] },
  ])
})

test('monarchSiblings: same normalised name across an old and a new account', () => {
  const mapping = [
    entry('wealthsimple', 'OLD1', 'acc-old', '🏠  Home'),
    entry('wealthsimple', 'NEW1', 'acc-new', '🏠 Home'),
    entry('wealthsimple', 'OTHER', 'acc-other', 'Savings'),
    entry('monarch', 'home', 'acc-old'),
    entry('monarch', 'savings', 'acc-other'),
  ]
  expect([...monarchSiblings(mapping)]).toEqual([['acc-old', ['acc-old', 'acc-new']]])
})

test('closedWealthsimpleAccounts: in the CSV export, not in the PDF export', () => {
  const csv = [
    { accountNumber: 'OPEN1', month: '2025-01' },
    { accountNumber: 'GONE1', month: '2025-03' },
    { accountNumber: 'GONE1', month: '2025-07' },
    { accountNumber: 'GONE2', month: '2026-02' },
  ]
  expect(closedWealthsimpleAccounts(csv, new Set(['OPEN1']))).toEqual([
    { accountNumber: 'GONE1', lastMonth: '2025-07', closedAt: '2025-07-31' },
    { accountNumber: 'GONE2', lastMonth: '2026-02', closedAt: '2026-02-28' },
  ])
  expect(closedWealthsimpleAccounts(csv, new Set())).toEqual([])
})
