import { randomBytes } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { encrypt } from '../../lib/crypto'
import { syncItem } from '../../lib/plaid/sync'
import { runAutonomousSync } from '../../lib/plaid/sync-all'
import { syncUserItems } from '../../lib/plaid/sync-user'
import { plaidTxn } from './helpers/fake-ledger'
import { fakeTables, type Row } from './helpers/fake-tables'

/**
 * The one sync, run whole: a stand-in for Plaid's client and in-memory tables.
 * Nothing connects; tokens, ids and amounts are made up.
 */

type Page = {
  added?: ReturnType<typeof plaidTxn>[]
  removed?: string[]
  more?: boolean
  next: string
}
type Bank = {
  /** One entry per /transactions/sync call: a page, or an error to throw. */
  pages: (Page | Error)[]
  /** Runs before each /transactions/sync answer. */
  onSync?: () => void
  balances?: Error | Record<string, number>
}

const globals = globalThis as unknown as { plaidClient?: unknown }
const saved = {
  client: globals.plaidClient,
  key: process.env.TOKEN_ENCRYPTION_KEY,
  ai: process.env.OPENROUTER_API_KEY,
}

test.beforeEach(() => {
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('hex')
  // Without a key the categoriser never calls the AI.
  delete process.env.OPENROUTER_API_KEY
})

test.afterEach(() => {
  globals.plaidClient = saved.client
  for (const [name, value] of [
    ['TOKEN_ENCRYPTION_KEY', saved.key],
    ['OPENROUTER_API_KEY', saved.ai],
  ] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

const plaidError = (code: string) =>
  Object.assign(new Error('Request failed with status code 400'), {
    response: { data: { error_code: code } },
  })

const UPDATED = '2026-12-24T15:00:00Z'

/** Each bank keyed by its Item id; its access token is `token-<id>`. */
function usePlaid(banks: Record<string, Bank>) {
  const cursors: (string | undefined)[] = []
  const bankOf = (token: string) => banks[token.replace('token-', '')]!
  globals.plaidClient = {
    transactionsSync: async (args: { access_token: string; cursor?: string }) => {
      cursors.push(args.cursor)
      const bank = bankOf(args.access_token)
      bank.onSync?.()
      const page = bank.pages.shift()
      if (!page) throw new Error('fake Plaid: no page left')
      if (page instanceof Error) throw page
      return {
        data: {
          added: page.added ?? [],
          modified: [],
          removed: (page.removed ?? []).map((transaction_id) => ({ transaction_id })),
          has_more: page.more ?? false,
          next_cursor: page.next,
          transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE',
        },
      }
    },
    accountsGet: async (args: { access_token: string }) => {
      const balances = bankOf(args.access_token).balances ?? {}
      if (balances instanceof Error) throw balances
      return {
        data: {
          accounts: Object.entries(balances).map(([account_id, current]) => ({
            account_id,
            balances: { current, available: null, limit: null, iso_currency_code: 'CAD' },
          })),
        },
      }
    },
    itemGet: async () => ({
      data: { status: { transactions: { last_successful_update: UPDATED } } },
    }),
  }
  return { cursors }
}

const item = (id: string, over: Row = {}): Row => ({
  id,
  userId: 'u1',
  institutionName: `Bank ${id}`,
  accessToken: encrypt(`token-${id}`),
  syncCursor: 'c1',
  status: 'ACTIVE',
  errorCode: null,
  updatedAt: new Date('2026-12-24T10:00:00Z'),
  ...over,
})

/** One chequing account per Item, linked as `p-<item>`. */
function useLedger(items: Row[], transactions: Row[] = []) {
  const account = items.map((i) => ({
    id: `acc-${i.id}`,
    userId: i.userId,
    type: 'CASH',
    role: 'SPENDING',
    tracksCashflow: true,
    cutoverDate: null,
  }))
  const plaidAccount: Row[] = items.map((i) => ({
    id: `link-${i.id}`,
    plaidItemId: i.id,
    plaidAccountId: `p-${i.id}`,
    accountId: `acc-${i.id}`,
    isActive: true,
    type: 'depository',
    balanceCurrent: null,
  }))
  const category: Row[] = [
    { id: 'cat-food', userId: 'u1', name: 'Groceries', type: 'PERSONAL', isActive: true },
  ]
  const accountOf = (r: Row) => ({ account: account.find((a) => a.id === r.accountId) ?? null })
  return fakeTables(
    {
      plaidItem: items,
      plaidAccount,
      account,
      transaction: transactions,
      category,
      categorizationRule: [
        {
          id: 'rule-1',
          userId: 'u1',
          pattern: 'corner shop',
          field: 'MERCHANT',
          matchType: 'CONTAINS',
          categoryId: 'cat-food',
          priority: 1,
          isActive: true,
          accountId: null,
          amountOp: null,
          amountValue: null,
        },
      ] as Row[],
      accountBalanceDay: [] as Row[],
      syncRun: [] as Row[],
    },
    {
      plaidAccount: accountOf,
      plaidItem: (r) => ({
        plaidAccounts: plaidAccount
          .filter((pa) => pa.plaidItemId === r.id)
          .map((pa) => ({ ...pa, ...accountOf(pa) })),
      }),
      categorizationRule: (r) => ({ category: category.find((c) => c.id === r.categoryId) }),
    }
  )
}

const charge = (id: string, name: string, amount: number, bank = 'i1') =>
  plaidTxn({ transaction_id: id, date: '2026-12-20', amount, name, account_id: `p-${bank}` })

test('a sync saves every page, files it by rule, moves the cursor and dates the balance', async () => {
  const db = useLedger([item('i1')])
  const { cursors } = usePlaid({
    i1: {
      pages: [
        { added: [charge('t1', 'CORNER SHOP 12', 8.5)], more: true, next: 'c2' },
        { added: [charge('t2', 'Payroll', -2000)], next: 'c3' },
      ],
      balances: { 'p-i1': 1234.5 },
    },
  })
  expect(await syncItem('i1')).toEqual({
    added: 2,
    modified: 0,
    removed: 0,
    balancesUpdated: 1,
    transactionsError: null,
    balanceError: null,
  })
  expect(cursors).toEqual(['c1', 'c2'])
  expect(db.transaction).toMatchObject([
    {
      plaidTransactionId: 't1',
      userId: 'u1',
      accountId: 'acc-i1',
      amount: -8.5,
      categoryId: 'cat-food',
      categorySource: 'RULE',
    },
    { plaidTransactionId: 't2', amount: 2000, categoryId: null },
  ])
  expect(db.plaidItem[0]!.syncCursor).toBe('c3')
  expect(db.plaidAccount[0]).toMatchObject({
    balanceCurrent: 1234.5,
    balanceLastUpdated: new Date(UPDATED),
  })
  expect(db.accountBalanceDay).toMatchObject([
    { accountId: 'acc-i1', userId: 'u1', balance: 1234.5, day: new Date('2026-12-24T00:00:00Z') },
  ])
})

test('when the rows cannot be saved the cursor stays, so the next sync brings them again', async () => {
  const db = useLedger([item('i1')])
  const table = db.db.transaction as { createMany: (args: unknown) => Promise<unknown> }
  const createMany = table.createMany
  table.createMany = async () => {
    throw new Error('insert failed')
  }
  const page = () => ({ added: [charge('t1', 'Corner shop', 8.5)], next: 'c2' })
  usePlaid({ i1: { pages: [page(), page()], balances: { 'p-i1': 50 } } })

  const failed = await syncItem('i1')
  expect(failed).toMatchObject({ added: 0, transactionsError: 'insert failed' })
  // The balances half does not depend on it.
  expect(failed).toMatchObject({ balancesUpdated: 1, balanceError: null })
  expect(db.plaidItem[0]!.syncCursor).toBe('c1')
  expect(db.transaction).toEqual([])

  table.createMany = createMany
  expect(await syncItem('i1')).toMatchObject({ added: 1, transactionsError: null })
  expect(db.plaidItem[0]!.syncCursor).toBe('c2')
})

test('pages that changed under the sync are fetched again from the saved cursor', async () => {
  const db = useLedger([item('i1')])
  const first = charge('t1', 'Corner shop', 8.5)
  const { cursors } = usePlaid({
    i1: {
      pages: [
        { added: [first], more: true, next: 'c2' },
        plaidError('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'),
        { added: [first], next: 'c9' },
      ],
    },
  })
  expect(await syncItem('i1')).toMatchObject({ added: 1, transactionsError: null })
  expect(cursors).toEqual(['c1', 'c2', 'c1'])
  expect(db.transaction).toHaveLength(1)
  expect(db.plaidItem[0]!.syncCursor).toBe('c9')
})

test('a connection another sync moved on meanwhile is read again, not overwritten', async () => {
  const items = [item('i1')]
  const db = useLedger(items)
  let calls = 0
  const { cursors } = usePlaid({
    i1: {
      pages: [{ added: [charge('t1', 'Corner shop', 8.5)], next: 'c2' }, { next: 'c6' }],
      onSync: () => {
        if (calls++ > 0) return
        // The webhook's sync of the same bank commits first.
        Object.assign(items[0]!, { syncCursor: 'c5', updatedAt: new Date() })
      },
    },
  })
  expect(await syncItem('i1')).toMatchObject({ added: 0, transactionsError: null })
  expect(cursors).toEqual(['c1', 'c5'])
  expect(db.transaction).toEqual([])
  expect(items[0]!.syncCursor).toBe('c6')
})

test('a broken login throws and asks for a reconnect; an outage does neither', async () => {
  const db = useLedger([item('i1'), item('i2')])
  usePlaid({
    i1: { pages: [plaidError('ITEM_LOGIN_REQUIRED')] },
    i2: {
      pages: [{ added: [charge('t1', 'Corner shop', 8.5, 'i2')], next: 'c2' }],
      balances: plaidError('INSTITUTION_DOWN'),
    },
  })
  await expect(syncItem('i1')).rejects.toThrow()
  expect(db.plaidItem[0]).toMatchObject({
    status: 'REAUTH_REQUIRED',
    errorCode: 'ITEM_LOGIN_REQUIRED',
    syncCursor: 'c1',
  })
  expect(await syncItem('i2')).toMatchObject({ added: 1, balanceError: 'INSTITUTION_DOWN' })
  expect(db.plaidItem[1]).toMatchObject({ status: 'ACTIVE', syncCursor: 'c2' })
  expect(db.transaction).toHaveLength(1)
})

test('the daily run records what it saved, what failed and what it skipped', async () => {
  const db = useLedger([
    item('i1'),
    item('i2'),
    item('i3', { status: 'REAUTH_REQUIRED', errorCode: 'ITEM_LOGIN_REQUIRED' }),
  ])
  usePlaid({
    i1: {
      pages: [{ added: [charge('t1', 'Corner shop', 8.5)], next: 'c2' }],
      balances: { 'p-i1': 10 },
    },
    i2: { pages: [plaidError('ITEM_LOGIN_REQUIRED')] },
  })
  const result = await runAutonomousSync('test')
  const counts = {
    status: 'COMPLETED',
    itemsSynced: 1,
    itemsFailed: 1,
    txnsAdded: 1,
    balancesUpdated: 1,
    reauthNeeded: 1,
  }
  expect(result).toMatchObject(counts)
  expect(db.syncRun).toHaveLength(1)
  expect(db.syncRun[0]).toMatchObject({
    ...counts,
    trigger: 'test',
    finishedAt: expect.any(Date),
    detail: {
      failedItems: [{ id: 'i2', phase: 'transactions', error: 'ITEM_LOGIN_REQUIRED' }],
      skippedItems: [{ id: 'i3', status: 'REAUTH_REQUIRED' }],
    },
  })
  // No bank text or token reaches the log row.
  expect(JSON.stringify(db.syncRun[0])).not.toMatch(/token-|Corner/)
})

test('a run that cannot start is recorded as failed, not thrown', async () => {
  const db = useLedger([item('i1')])
  Object.assign(db.db.plaidItem as object, {
    findMany: async () => {
      throw new Error('connection lost')
    },
  })
  // The caller gets a fixed word; the cause stays in the private log row.
  expect(await runAutonomousSync('test')).toMatchObject({
    status: 'FAILED',
    error: 'SYNC_FAILED',
  })
  expect(db.syncRun[0]).toMatchObject({ status: 'FAILED', error: 'connection lost' })
})

test('the daily run answers with Plaid codes or a fixed word, never database text', async () => {
  const db = useLedger([item('i1'), item('i2')])
  const leak = 'Invalid `prisma.transaction.upsert()` invocation: relation "transactions"'
  usePlaid({
    i1: { pages: [new Error(leak)] },
    i2: { pages: [{ next: 'c2' }], balances: plaidError('INSTITUTION_DOWN') },
  })
  const result = await runAutonomousSync('test')
  expect(result.failedItems).toEqual([
    expect.objectContaining({ id: 'i1', phase: 'transactions', error: 'SYNC_FAILED' }),
    expect.objectContaining({ id: 'i2', phase: 'balances', error: 'INSTITUTION_DOWN' }),
  ])
  expect(JSON.stringify(result)).not.toMatch(/prisma|relation/)
  // The row keeps the cause, for whoever reads the database.
  expect(JSON.stringify(db.syncRun[0])).toContain('prisma.transaction.upsert')
})

test('Sync runs the signed-in user’s working banks only', async () => {
  const db = useLedger([
    item('i1'),
    item('i2', { userId: 'u2' }),
    item('i3', { status: 'REAUTH_REQUIRED' }),
  ])
  const page = (id: string) => ({ added: [charge(`t-${id}`, 'Shop', 5, id)], next: 'c2' })
  usePlaid({
    i1: { pages: [page('i1')] },
    i2: { pages: [page('i2')] },
    i3: { pages: [page('i3')] },
  })
  expect(await syncUserItems('u1')).toMatchObject({ itemsSynced: 1, itemsFailed: 0, totalAdded: 1 })
  expect(db.transaction.map((t) => t.plaidTransactionId)).toEqual(['t-i1'])
})
