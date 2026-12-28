import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  bankUpdatedAt,
  dailyBalanceRows,
  writeBalances,
  type PlaidBalanceAccount,
} from '../../lib/plaid/balances'
import { staleAccounts } from '../../lib/finance/account-status'

const TORONTO = 'America/Toronto'

const ACCOUNTS: PlaidBalanceAccount[] = [
  {
    account_id: 'a1',
    balances: { current: 100, available: null, limit: 1000, iso_currency_code: 'CAD' },
  },
]

test('writeBalances counts rows written, not accounts returned', async () => {
  const writes: unknown[] = []
  const db = {
    plaidAccount: {
      async updateMany(args: { where: { plaidAccountId: string } }) {
        writes.push(args)
        return { count: args.where.plaidAccountId === 'a1' ? 1 : 0 }
      },
    },
  }
  const extra: PlaidBalanceAccount = {
    account_id: 'gone',
    balances: { current: 1, available: 1, limit: null },
  }
  const now = new Date('2026-11-20T12:00:00Z')
  expect(await writeBalances(db, 'item', [...ACCOUNTS, extra], now)).toBe(1)
  expect(writes[0]).toEqual({
    where: { plaidAccountId: 'a1', plaidItemId: 'item' },
    data: {
      balanceCurrent: 100,
      balanceAvailable: null,
      balanceLimit: 1000,
      balanceLastUpdated: now,
      isoCurrencyCode: 'CAD',
    },
  })
})

test('nothing calls the live balance endpoint: it logs in to the bank and broke Amex and CIBC', () => {
  for (const file of [
    'lib/plaid/sync.ts',
    'lib/plaid/sync-all.ts',
    'lib/plaid/sync-user.ts',
    'actions/finance/plaid.ts',
    'app/api/plaid/webhook/route.ts',
    'app/api/plaid/exchange-token/route.ts',
  ]) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/accountsBalanceGet\s*\(/)
  }
})

test('every sync path runs the one sync, transactions and balances together', () => {
  const sync = readFileSync('lib/plaid/sync.ts', 'utf8')
  expect(sync).not.toMatch(/export async function syncTransactions/)
  for (const file of [
    'lib/plaid/sync-all.ts',
    'lib/plaid/sync-user.ts',
    'actions/finance/plaid.ts',
    'app/api/plaid/webhook/route.ts',
  ]) {
    expect(readFileSync(file, 'utf8'), file).toMatch(/syncItem\(/)
  }
})

test('daily balances: Plaid accounts mapped to one account are summed, in cents', () => {
  const rows = dailyBalanceRows(
    [
      { accountId: 'acc', accountType: 'CASH', plaidType: 'depository', current: 100.1 },
      { accountId: 'acc', accountType: 'CASH', plaidType: 'depository', current: 0.2 },
      { accountId: 'other', accountType: 'INVESTMENT', plaidType: 'investment', current: 5000 },
    ],
    new Date('2026-12-01T17:00:00Z'),
    () => TORONTO
  )
  expect(rows).toEqual([
    { accountId: 'acc', day: '2026-12-01', balance: 100.3 },
    { accountId: 'other', day: '2026-12-01', balance: 5000 },
  ])
})

test('daily balances: liabilities are stored as the amount owed', () => {
  const rows = dailyBalanceRows(
    [
      // A card: Plaid already reports what is owed as positive.
      { accountId: 'card', accountType: 'CREDIT_CARD', plaidType: 'credit', current: 120 },
      // A line of credit Plaid files as investment, sent as −120: still 120 owed.
      { accountId: 'loc', accountType: 'DEBT', plaidType: 'investment', current: -120 },
    ],
    new Date('2026-12-01T17:00:00Z'),
    () => TORONTO
  )
  expect(rows).toEqual([
    { accountId: 'card', day: '2026-12-01', balance: 120 },
    { accountId: 'loc', day: '2026-12-01', balance: 120 },
  ])
})

test('daily balances: no current balance is skipped, not saved as zero', () => {
  const rows = dailyBalanceRows(
    [
      { accountId: 'empty', accountType: 'CASH', plaidType: 'depository', current: null },
      { accountId: 'half', accountType: 'CASH', plaidType: 'depository', current: null },
      { accountId: 'half', accountType: 'CASH', plaidType: 'depository', current: 40 },
    ],
    new Date('2026-12-01T17:00:00Z'),
    () => TORONTO
  )
  expect(rows).toEqual([{ accountId: 'half', day: '2026-12-01', balance: 40 }])
})

test('daily balances: the day is the Toronto date', () => {
  const rows = dailyBalanceRows(
    [{ accountId: 'acc', accountType: 'CASH', plaidType: 'depository', current: 1 }],
    new Date('2026-12-01T03:00:00Z'),
    () => TORONTO
  )
  expect(rows[0]?.day).toBe('2026-11-30')
})

test('the sync saves a daily balance after writing balances', () => {
  const sync = readFileSync('lib/plaid/sync.ts', 'utf8')
  const fn = sync.slice(sync.indexOf('async function refreshItemBalances'))
  expect(fn.indexOf('writeBalances(')).toBeGreaterThan(-1)
  expect(fn.indexOf('dailyBalanceRows(')).toBeGreaterThan(fn.indexOf('writeBalances('))
  expect(fn).toMatch(/accountBalanceDay\.upsert\(/)
})

test('a failed daily balance save is logged, not a balance failure', () => {
  const sync = readFileSync('lib/plaid/sync.ts', 'utf8')
  const fn = sync.slice(
    sync.indexOf('async function refreshItemBalances'),
    sync.indexOf('async function saveDailyBalances')
  )
  expect(fn).toMatch(/try \{\s*await saveDailyBalances\(/)
  expect(fn).toMatch(/catch \(error\) \{\s*console\.error\(`Daily balances failed/)
})

test('a feed stalled at Plaid keeps the day its balance is from', () => {
  // Plaid still answers on 31 December, with what it last got on the 10th.
  const now = new Date('2026-12-31T15:00:00Z')
  const asOf = bankUpdatedAt(
    { transactions: { last_successful_update: '2026-12-10T09:00:00Z' } },
    now
  )
  expect(asOf).toEqual(new Date('2026-12-10T09:00:00Z'))
  const cash = { accountId: 'acc', accountType: 'CASH', plaidType: 'depository' } as const
  // So the month close finds no 31 December row, and the account shows as stale.
  expect(dailyBalanceRows([{ ...cash, current: 500, asOf }], now, () => TORONTO)).toEqual([
    { accountId: 'acc', day: '2026-12-10', balance: 500 },
  ])
  expect(
    staleAccounts([{ name: 'Chequing', plaidAccounts: [{ balanceLastUpdated: asOf }] }], +now)
  ).toEqual([{ name: 'Chequing', days: 21 }])
})

test('the bank’s update time: investments count, unknown or future means now', () => {
  const now = new Date('2026-12-31T15:00:00Z')
  const at = '2026-12-30T09:00:00Z'
  expect(bankUpdatedAt({ investments: { last_successful_update: at } }, now)).toEqual(new Date(at))
  expect(bankUpdatedAt(null, now)).toEqual(now)
  expect(bankUpdatedAt({ transactions: { last_successful_update: null } }, now)).toEqual(now)
  expect(
    bankUpdatedAt({ transactions: { last_successful_update: '2027-01-02T00:00:00Z' } }, now)
  ).toEqual(now)
})

test('daily balances: an account fed by two banks is not saved while one is days behind', () => {
  const cash = { accountId: 'acc', accountType: 'CASH', plaidType: 'depository' } as const
  const row = (asOf: string) => ({ ...cash, current: 10, asOf: new Date(asOf) })
  const now = new Date('2026-12-31T15:00:00Z')
  expect(
    dailyBalanceRows([row('2026-12-31T09:00:00Z'), row('2026-12-10T09:00:00Z')], now, () => TORONTO)
  ).toEqual([])
  expect(
    dailyBalanceRows([row('2026-12-31T09:00:00Z'), row('2026-12-30T20:00:00Z')], now, () => TORONTO)
  ).toEqual([{ accountId: 'acc', day: '2026-12-31', balance: 20 }])
})
