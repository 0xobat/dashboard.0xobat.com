import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { AccountBase } from 'plaid'
import {
  accountChoices,
  finishConnection,
  linkMoreAccounts,
  type ExistingAccount,
} from '../../lib/plaid/link-accounts'
import { persistSyncResults } from '../../lib/plaid/persist'
import { fakeLedger, plaidTxn } from './helpers/fake-ledger'

const bank = (id: string, name: string, type: string, subtype: string): AccountBase =>
  ({
    account_id: id,
    name,
    official_name: null,
    type,
    subtype,
    mask: '1234',
    balances: { current: 100, available: 100, limit: null, iso_currency_code: 'CAD' },
  }) as unknown as AccountBase

const existing = (a: Partial<ExistingAccount> & { id: string }): ExistingAccount => ({
  name: a.id,
  type: 'CASH',
  subtype: 'checking',
  institution: 'CIBC',
  tracksCashflow: true,
  plaidAccounts: [],
  ...a,
})

const CHQ = bank('p-chq', 'Smart Account', 'depository', 'checking')
const SAV = bank('p-sav', 'eAdvantage', 'depository', 'savings')
const TFSA = bank('p-tfsa', 'TFSA', 'investment', 'tfsa')

test('a savings or investment account can go back to the account it fed before', () => {
  const savings = existing({
    id: 'sav',
    name: 'Rainy day',
    subtype: 'savings',
    tracksCashflow: false,
  })
  const tfsa = existing({
    id: 'tfsa',
    name: 'My TFSA',
    type: 'INVESTMENT',
    subtype: 'tfsa',
    tracksCashflow: false,
  })
  const linked = existing({ id: 'busy', plaidAccounts: [{ id: 'x' }] })
  const got = accountChoices(
    [CHQ, SAV, TFSA],
    [existing({ id: 'chq' }), savings, tfsa, linked],
    'CIBC'
  )
  expect(got.accounts.map((a) => a.suggestedMatch?.id)).toEqual(['chq', 'sav', 'tfsa'])
  expect(got.eligibleAccounts.map((a) => a.id)).toEqual(['chq', 'sav', 'tfsa'])
})

test('suggestions: a name wins over order, and another bank’s savings is not guessed', () => {
  const got = accountChoices(
    [CHQ, SAV],
    [
      existing({ id: 'first' }),
      existing({ id: 'named', name: 'smart account' }),
      existing({ id: 'other', subtype: 'savings', institution: 'EQ Bank', tracksCashflow: false }),
    ],
    'CIBC'
  )
  expect(got.accounts.map((a) => a.suggestedMatch?.id ?? null)).toEqual(['named', null])
  // Not suggested, but the user can still pick it.
  expect(got.eligibleAccounts.map((a) => a.id)).toContain('other')
})

const pendingItem = () => ({ id: 'i2', userId: 'u1', status: 'PENDING_MAPPING', syncCursor: null })
const account = (id: string, over = {}) => ({
  id,
  userId: 'u1',
  tracksCashflow: true,
  role: 'SPENDING',
  ...over,
})
const request = (accounts: AccountBase[], mappings: Record<string, string> = {}) => ({
  itemId: 'i2',
  userId: 'u1',
  institution: 'CIBC',
  accounts,
  mappings,
})

test('disconnect, connect again, map to the same account: nothing is counted twice', async () => {
  const db = fakeLedger({
    // Left by the old connection, whose plaid_accounts row is gone.
    transactions: [
      {
        id: 't1',
        date: '2026-12-01',
        amount: -40,
        description: 'Loblaws',
        plaidTransactionId: 'old1',
      },
      {
        id: 't2',
        date: '2026-12-02',
        amount: -60,
        description: 'Hydro',
        plaidTransactionId: 'old2',
      },
    ],
    accounts: [account('chq')],
    plaidItems: [pendingItem()],
  })
  await finishConnection(db.client, request([CHQ], { 'p-chq': 'chq' }))
  const updatedAt = new Date()
  Object.assign(db.plaidItems[0]!, { updatedAt })
  await persistSyncResults(db.tx, {
    item: {
      id: 'i2',
      userId: 'u1',
      updatedAt,
      syncCursor: null,
      plaidAccounts: [
        {
          plaidAccountId: 'p-chq',
          accountId: 'chq',
          isActive: true,
          account: { tracksCashflow: true, role: 'SPENDING', cutoverDate: null },
        },
      ],
    },
    added: [
      plaidTxn({ transaction_id: 'new1', date: '2026-12-01', amount: 40, name: 'Loblaws' }),
      plaidTxn({ transaction_id: 'new2', date: '2026-12-02', amount: 60, name: 'Hydro' }),
    ],
    modified: [],
    removed: [],
    historyReady: true,
    newCursor: 'c1',
    categories: new Map(),
    modifiedCategories: new Map(),
  })
  expect(db.total()).toBe(-100)
  expect(db.transactions.map((t) => t.plaidTransactionId)).toEqual(['new1', 'new2'])
})

test('an account another connection still feeds keeps its ids', async () => {
  const db = fakeLedger({
    transactions: [
      { id: 't1', date: '2026-12-01', amount: -40, description: 'A', plaidTransactionId: 'live' },
    ],
    accounts: [account('chq')],
    plaidItems: [pendingItem()],
    plaidAccounts: [{ plaidItemId: 'i1', plaidAccountId: 'x', accountId: 'chq', isActive: true }],
  })
  await finishConnection(db.client, request([CHQ], { 'p-chq': 'chq' }))
  expect(db.transactions[0]).toMatchObject({ plaidTransactionId: 'live' })
})

test('matching a savings account does not start counting it as cash flow', async () => {
  const db = fakeLedger({
    accounts: [account('sav', { tracksCashflow: false })],
    plaidItems: [pendingItem()],
  })
  const linked = await finishConnection(db.client, request([SAV], { 'p-sav': 'sav' }))
  expect(linked).toMatchObject([{ accountId: 'sav', mapped: true }])
  expect(db.accounts).toHaveLength(1)
  expect(db.accounts[0]).toMatchObject({ tracksCashflow: false })
})

test('a failure half way leaves nothing behind, and trying again finishes', async () => {
  const db = fakeLedger({ accounts: [], plaidItems: [pendingItem()] })
  const create = db.tx.plaidAccount.create
  let calls = 0
  db.tx.plaidAccount.create = (async (args: never) => {
    if (++calls === 2) throw new Error('connection dropped')
    return create(args)
  }) as unknown as typeof create

  const all = request([CHQ, SAV, TFSA])
  await expect(finishConnection(db.client, all)).rejects.toThrow('connection dropped')
  // Not ACTIVE, so the cron does not sync it and move its cursor.
  expect(db.plaidItems[0]).toMatchObject({ status: 'PENDING_MAPPING' })
  expect(db.accounts).toHaveLength(0)
  expect(db.plaidAccounts).toHaveLength(0)
  expect(db.auditLog).toHaveLength(0)

  expect(await finishConnection(db.client, all)).toHaveLength(3)
  expect(db.plaidItems[0]).toMatchObject({ status: 'ACTIVE' })
  expect(db.auditLog).toMatchObject([{ actor: 'web', tool: 'connect_bank', entityId: 'i2' }])
  // A second submit finds nothing to finish.
  expect(await finishConnection(db.client, all)).toBeNull()
})

test('an account linked later gets its history: the cursor starts over', async () => {
  const item = { id: 'i2', userId: 'u1', status: 'ACTIVE', syncCursor: 'c9' }
  const card = fakeLedger({ accounts: [], plaidItems: [{ ...item }] })
  await linkMoreAccounts(card.client, request([bank('p-visa', 'Visa', 'credit', 'credit card')]))
  expect(card.plaidItems[0]).toMatchObject({ syncCursor: null, updatedAt: expect.any(Date) })

  // A balance-only account has no transactions to fetch.
  const tfsa = fakeLedger({ accounts: [], plaidItems: [{ ...item }] })
  await linkMoreAccounts(tfsa.client, request([TFSA]))
  expect(tfsa.plaidItems[0]).toMatchObject({ syncCursor: 'c9' })
})

test('“Choose accounts” never creates an account the user did not pick', () => {
  const src = readFileSync('actions/finance/plaid.ts', 'utf8')
  const fn = src.slice(
    src.indexOf('export async function syncPlaidAccounts'),
    src.indexOf('export async function linkPlaidAccounts')
  )
  expect(fn).not.toMatch(/\.create\(|linkMoreAccounts\(/)
  expect(fn).toMatch(/available,/)
})
