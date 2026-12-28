import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { persistSyncResults, type SyncChanges } from '../../lib/plaid/persist'
import { splitAddedForCategorising, type AddedAction } from '../../lib/plaid/match-added'
import { fakeLedger, plaidTxn } from './helpers/fake-ledger'

const READ_AT = new Date('2026-12-26T10:00:00Z')

const link = {
  plaidAccountId: 'p-chq',
  accountId: 'chq',
  isActive: true,
  account: { tracksCashflow: true, role: 'SPENDING' as const, cutoverDate: null as Date | null },
}

function setup(
  transactions: Parameters<typeof fakeLedger>[0]['transactions'],
  options: { cursor?: string | null; otherItem?: boolean; cutover?: string } = {}
) {
  const cursor = options.cursor === undefined ? 'c1' : options.cursor
  const db = fakeLedger({
    transactions,
    plaidItems: [{ id: 'i1', userId: 'u1', syncCursor: cursor, updatedAt: READ_AT }],
    plaidAccounts: [
      { plaidItemId: 'i1', plaidAccountId: 'p-chq', accountId: 'chq', isActive: true },
      ...(options.otherItem
        ? [{ plaidItemId: 'i2', plaidAccountId: 'p-other', accountId: 'chq', isActive: true }]
        : []),
    ],
  })
  const cutoverDate = options.cutover ? new Date(`${options.cutover}T00:00:00Z`) : null
  const run = (changes: Partial<SyncChanges>) =>
    persistSyncResults(db.tx, {
      item: {
        id: 'i1',
        userId: 'u1',
        updatedAt: READ_AT,
        syncCursor: cursor,
        plaidAccounts: [{ ...link, account: { ...link.account, cutoverDate } }],
      },
      added: [],
      modified: [],
      removed: [],
      newCursor: 'c2',
      historyReady: true,
      categories: new Map(),
      modifiedCategories: new Map(),
      ...changes,
    })
  return { db, run }
}

const auto = (categoryId: string, source: 'RULE' | 'IMPORT' | 'AI' = 'IMPORT') => ({
  categoryId,
  isTransfer: false,
  categorySource: source,
})

// ── Re-linking a bank ────────────────────────────────────────────────────────

test('relink: rows stored under the old connection are not inserted again', async () => {
  // The link step cleared the old connection's ids (link-accounts.ts).
  const { db, run } = setup(
    [
      {
        id: 't1',
        date: '2026-12-01',
        amount: -40,
        description: 'Loblaws',
        originalDescription: 'LOBLAWS #1',
      },
      // Renamed by hand: only the bank's own text still matches.
      {
        id: 't2',
        date: '2026-12-02',
        amount: -30,
        description: 'Barber',
        originalDescription: 'SQ *1234',
        descriptionEdited: true,
        notes: 'cut',
      },
      // Excluded by hand: it must stay excluded, not come back.
      {
        id: 't3',
        date: '2026-12-03',
        amount: -900,
        description: 'Venue',
        originalDescription: 'VENUE',
        isExcluded: true,
      },
    ],
    { cursor: null }
  )
  await run({
    added: [
      plaidTxn({
        transaction_id: 'n1',
        date: '2026-12-01',
        amount: 40,
        name: 'LOBLAWS #1',
        merchant_name: 'Loblaws',
      }),
      plaidTxn({ transaction_id: 'n2', date: '2026-12-02', amount: 30, name: 'SQ *1234' }),
      plaidTxn({ transaction_id: 'n3', date: '2026-12-03', amount: 900, name: 'VENUE' }),
      plaidTxn({ transaction_id: 'n4', date: '2026-12-04', amount: 5, name: 'NEW SHOP' }),
    ],
  })
  expect(db.transactions).toHaveLength(4)
  expect(db.total()).toBe(-75)
  expect(db.transactions.slice(0, 3)).toMatchObject([
    { id: 't1', plaidTransactionId: 'n1' },
    { id: 't2', plaidTransactionId: 'n2', description: 'Barber', notes: 'cut' },
    { id: 't3', plaidTransactionId: 'n3', isExcluded: true },
  ])
})

test('relink: equal charges on one day pair one for one, and a third is new', async () => {
  const coffee = {
    date: '2026-12-01',
    amount: -4,
    description: 'Cafe',
    originalDescription: 'CAFE',
  }
  const { db, run } = setup(
    [
      { id: 'a', ...coffee },
      { id: 'b', ...coffee },
    ],
    { cursor: null }
  )
  const again = (id: string) =>
    plaidTxn({ transaction_id: id, date: '2026-12-01', amount: 4, name: 'CAFE' })
  await run({ added: [again('n1'), again('n2'), again('n3')] })
  expect(db.transactions.map((t) => t.plaidTransactionId)).toEqual(['n1', 'n2', 'n3'])
})

test('relink: the bank text changed, and the exact match is still paired first', async () => {
  const { db, run } = setup(
    [
      { id: 'a', date: '2026-12-01', amount: -50, description: 'INTERAC E-TRF 99' },
      { id: 'b', date: '2026-12-01', amount: -50, description: 'Gym' },
    ],
    { cursor: null }
  )
  await run({
    added: [
      plaidTxn({ transaction_id: 'n1', date: '2026-12-01', amount: 50, name: 'e-Transfer sent' }),
      plaidTxn({ transaction_id: 'n2', date: '2026-12-01', amount: 50, name: 'Gym' }),
    ],
  })
  expect(db.transactions).toHaveLength(2)
  expect(db.transactions).toMatchObject([
    { id: 'a', plaidTransactionId: 'n1' },
    { id: 'b', plaidTransactionId: 'n2' },
  ])
})

test('a live row of the same day and amount is never taken by a new charge', async () => {
  const { db, run } = setup([
    { id: 'a', date: '2026-12-01', amount: -4, description: 'Cafe', plaidTransactionId: 'old' },
  ])
  await run({
    added: [plaidTxn({ transaction_id: 'n1', date: '2026-12-01', amount: 4, name: 'Cafe' })],
  })
  expect(db.transactions.map((t) => t.plaidTransactionId)).toEqual(['old', 'n1'])
})

test('relink: a pending row of the old connection takes its posted version', async () => {
  const { db, run } = setup(
    [
      {
        id: 'p',
        date: '2026-12-20',
        amount: -80,
        description: 'Uber',
        originalDescription: 'UBER',
        isPending: true,
        categoryId: 'travel',
        categorySource: 'USER',
        notes: 'airport',
      },
      { id: 'dropped', date: '2026-12-21', amount: -1, description: 'Hold', isPending: true },
    ],
    { cursor: null }
  )
  await run({
    added: [plaidTxn({ transaction_id: 'n1', date: '2026-12-22', amount: 80, name: 'UBER' })],
  })
  expect(db.transactions).toHaveLength(1)
  expect(db.transactions[0]).toMatchObject({
    id: 'p',
    plaidTransactionId: 'n1',
    isPending: false,
    date: new Date('2026-12-22T00:00:00Z'),
    categoryId: 'travel',
    categorySource: 'USER',
    notes: 'airport',
  })
})

test('cutover: imported days stay the import’s, and an echo just after is skipped', async () => {
  const { db, run } = setup(
    [
      {
        id: 'imp',
        date: '2026-11-19',
        amount: -20,
        description: 'UBER EATS TORONTO',
        importBatchId: 'b1',
        source: 'CSV',
      },
    ],
    { cursor: null, cutover: '2026-11-20' }
  )
  await run({
    added: [
      plaidTxn({ transaction_id: 'n1', date: '2026-11-19', amount: 20, name: 'Uber Eats' }),
      plaidTxn({ transaction_id: 'n2', date: '2026-11-21', amount: 20, name: 'Uber Eats' }),
      plaidTxn({ transaction_id: 'n3', date: '2026-11-22', amount: 20, name: 'Uber Eats' }),
    ],
  })
  // n1 is covered, one echo is absorbed, the second equal charge is real.
  expect(db.transactions.map((t) => t.plaidTransactionId)).toEqual([null, 'n3'])
})

// ── A pending transaction posts ─────────────────────────────────────────────

const pendingRow = {
  id: 'p',
  date: '2026-12-20',
  amount: -891.6,
  description: 'E-transfer',
  originalDescription: 'INTERAC E-TRANSFER',
  isPending: true,
  plaidTransactionId: 'pend',
}
const posted = (over = {}) =>
  plaidTxn({
    transaction_id: 'post',
    pending_transaction_id: 'pend',
    date: '2026-12-22',
    amount: 891.6,
    name: 'INTERAC E-TRANSFER SENT',
    ...over,
  })
const removedPending = [{ transaction_id: 'pend', account_id: 'p-chq' }]

test('posting keeps the category, notes, exclusion and name set by hand', async () => {
  const { db, run } = setup([
    {
      ...pendingRow,
      description: 'Rent to landlord',
      descriptionEdited: true,
      categoryId: 'rent',
      categorySource: 'USER',
      isTransfer: false,
      isExcluded: true,
      notes: 'December',
    },
  ])
  const counts = await run({
    added: [posted()],
    removed: removedPending,
    categories: new Map([
      ['post', { categoryId: 'transfer', isTransfer: true, categorySource: 'IMPORT' }],
    ]),
  })
  expect(db.transactions).toHaveLength(1)
  expect(db.transactions[0]).toMatchObject({
    id: 'p',
    plaidTransactionId: 'post',
    isPending: false,
    date: new Date('2026-12-22T00:00:00Z'),
    description: 'Rent to landlord',
    originalDescription: 'INTERAC E-TRANSFER SENT',
    categoryId: 'rent',
    categorySource: 'USER',
    isTransfer: false,
    isExcluded: true,
    notes: 'December',
  })
  expect(counts).toEqual({ added: 0, modified: 1, removed: 0 })
})

test('posting takes the posted amount, and a rule may re-file a guess', async () => {
  const { db, run } = setup([
    { ...pendingRow, categoryId: 'guess', categorySource: 'AI', notes: 'tip to come' },
  ])
  await run({
    added: [posted({ amount: 900 })],
    removed: removedPending,
    categories: new Map([['post', auto('ruled', 'RULE')]]),
  })
  expect(db.transactions).toHaveLength(1)
  expect(db.transactions[0]).toMatchObject({
    id: 'p',
    amount: -900,
    notes: 'tip to come',
    categoryId: 'ruled',
    description: 'INTERAC E-TRANSFER SENT',
  })
})

test('posting relinks an imported row, and a removal never deletes one', async () => {
  const imported = { ...pendingRow, importBatchId: 'b1', source: 'CSV', description: 'Import text' }
  const a = setup([imported])
  await a.run({ added: [posted()], removed: removedPending })
  expect(a.db.transactions).toHaveLength(1)
  expect(a.db.transactions[0]).toMatchObject({
    plaidTransactionId: 'post',
    description: 'Import text',
    date: new Date('2026-12-20T00:00:00Z'),
  })

  const b = setup([imported])
  await b.run({ removed: removedPending })
  expect(b.db.transactions).toHaveLength(1)
  expect(b.db.transactions[0]).toMatchObject({ plaidTransactionId: null })
})

test('a replaced Plaid id moves to the same row, imported or not', async () => {
  const gym = {
    id: 'gym',
    date: '2026-12-20',
    amount: -50,
    description: 'Gym',
    plaidTransactionId: 'old',
    notes: 'yearly',
  }
  const replaced = {
    added: [plaidTxn({ transaction_id: 'new', date: '2026-12-20', amount: 50, name: 'Gym' })],
    removed: [{ transaction_id: 'old', account_id: 'p-chq' }],
  }
  for (const origin of [{ importBatchId: 'b1', source: 'CSV' }, {}]) {
    const { db, run } = setup([{ ...gym, ...origin }])
    await run(replaced)
    expect(db.total()).toBe(-50)
    expect(db.transactions).toMatchObject([
      { id: 'gym', plaidTransactionId: 'new', notes: 'yearly' },
    ])
  }
})

test('a replaced id goes to the row that had it, not to an equal row without one', async () => {
  const cafe = { date: '2026-12-20', amount: -4, description: 'Cafe' }
  const { db, run } = setup([
    { id: 'imp', ...cafe, importBatchId: 'b1', source: 'CSV' },
    { id: 'live', ...cafe, plaidTransactionId: 'old' },
  ])
  await run({
    added: [plaidTxn({ transaction_id: 'new', date: '2026-12-20', amount: 4, name: 'Cafe' })],
    removed: [{ transaction_id: 'old', account_id: 'p-chq' }],
  })
  expect(db.transactions).toMatchObject([
    { id: 'imp', plaidTransactionId: null },
    { id: 'live', plaidTransactionId: 'new' },
  ])
})

test('a removed row is not taken by another merchant’s charge of the same day and amount', async () => {
  const { db, run } = setup([
    { id: 'gym', date: '2026-12-20', amount: -50, description: 'Gym', plaidTransactionId: 'old' },
  ])
  await run({
    added: [plaidTxn({ transaction_id: 'new', date: '2026-12-20', amount: 50, name: 'Shoes' })],
    removed: [{ transaction_id: 'old', account_id: 'p-chq' }],
  })
  expect(db.transactions).toMatchObject([{ plaidTransactionId: 'new', description: 'Shoes' }])
})

test('posting leaves a row whose transfer flag was switched off for review', async () => {
  const transfer = (categorySource: 'IMPORT' | 'AI' | 'RULE') =>
    new Map([['post', { categoryId: 'transfer', isTransfer: true, categorySource }]])
  for (const source of ['IMPORT', 'AI'] as const) {
    // Switched off by hand: no category, no source, not a transfer.
    const { db, run } = setup([pendingRow])
    await run({ added: [posted()], removed: removedPending, categories: transfer(source) })
    expect(db.transactions).toMatchObject([
      {
        plaidTransactionId: 'post',
        isPending: false,
        categoryId: null,
        categorySource: null,
        isTransfer: false,
      },
    ])
  }
  // A rule is the owner's own choice, so it still files the row.
  const ruled = setup([pendingRow])
  await ruled.run({
    added: [posted()],
    removed: removedPending,
    categories: transfer('RULE'),
  })
  expect(ruled.db.transactions).toMatchObject([{ categoryId: 'transfer', isTransfer: true }])
})

test('the categoriser is asked only for rows that can take its answer', () => {
  const action = (
    kind: AddedAction['kind'],
    id: string,
    categoryId: string | null = null,
    categorySource: 'AI' | 'USER' | null = null
  ) =>
    ({
      kind,
      added: { txn: plaidTxn({ transaction_id: id, date: '2026-12-20', amount: 1 }) },
      row: { categoryId, categorySource },
    }) as unknown as AddedAction
  const { fill, ruleOnly } = splitAddedForCategorising([
    action('create', 'new'),
    // A bank connected again: stored rows only take the new id.
    action('link', 'stored-empty'),
    action('link', 'stored-guess', 'c', 'AI'),
    action('post', 'posted-empty'),
    action('post', 'posted-guess', 'c', 'AI'),
    action('post', 'posted-user', 'c', 'USER'),
  ])
  expect(fill.map((a) => a.txn.transaction_id)).toEqual(['new', 'posted-empty'])
  expect(ruleOnly.map((a) => a.txn.transaction_id)).toEqual(['posted-guess'])
})

test('a pending row that is dropped is still deleted', async () => {
  const { db, run } = setup([pendingRow])
  expect(await run({ removed: removedPending })).toEqual({ added: 0, modified: 0, removed: 1 })
  expect(db.transactions).toHaveLength(0)
})

// ── A cursor reset ──────────────────────────────────────────────────────────

test('reset: a pending row that posted meanwhile does not stay beside its posted row', async () => {
  const { db, run } = setup([{ ...pendingRow, amount: -120 }], { cursor: null })
  await run({ added: [posted({ amount: 120, pending_transaction_id: null, name: 'OTHER TEXT' })] })
  expect(db.transactions).toHaveLength(1)
  expect(db.total()).toBe(-120)
})

test('reset: a pending row Plaid still lists stays, and so does another bank’s', async () => {
  const still = setup([pendingRow], { cursor: null })
  await still.run({
    added: [plaidTxn({ transaction_id: 'pend', date: '2026-12-20', amount: 891.6, pending: true })],
  })
  expect(still.db.transactions).toHaveLength(1)

  const shared = setup([pendingRow], { cursor: null, otherItem: true })
  await shared.run({ added: [] })
  expect(shared.db.transactions).toHaveLength(1)
})

test('pending rows are only cleared by a full, ready history', async () => {
  const notReady = setup([pendingRow], { cursor: null })
  await notReady.run({ added: [], newCursor: '', historyReady: false })
  expect(notReady.db.transactions).toHaveLength(1)

  const incremental = setup([pendingRow], { cursor: 'c1' })
  await incremental.run({ added: [] })
  expect(incremental.db.transactions).toHaveLength(1)
})

// ── Names, overlap and size ─────────────────────────────────────────────────

test('a Plaid update keeps a name edited by hand and refreshes any other', async () => {
  const base = { date: '2026-12-01', amount: -30, originalDescription: 'SQ *1234' }
  const { db, run } = setup([
    { id: 'a', ...base, description: 'Barber', descriptionEdited: true, plaidTransactionId: 'x' },
    { id: 'b', ...base, description: 'SQ *1234', plaidTransactionId: 'y' },
  ])
  const change = (id: string) =>
    plaidTxn({
      transaction_id: id,
      date: '2026-12-01',
      amount: 35,
      name: 'SQ *1234',
      merchant_name: 'Square',
    })
  await run({ modified: [change('x'), change('y')] })
  expect(db.transactions).toMatchObject([
    { description: 'Barber', amount: -35 },
    { description: 'Square', amount: -35 },
  ])
})

test('a rename through update_transaction is marked as made by hand', () => {
  expect(readFileSync('lib/finance/mutations.ts', 'utf8')).toMatch(
    /data\.description = name\s[^}]*data\.descriptionEdited = true/
  )
})

test('overlap: a sync that a newer one overtook saves nothing', async () => {
  const { db, run } = setup([])
  // Sync B saved the posted row and moved the cursor past the removal.
  Object.assign(db.plaidItems[0]!, {
    syncCursor: 'cB',
    updatedAt: new Date('2026-12-26T10:00:05Z'),
  })
  const result = await run({
    added: [plaidTxn({ transaction_id: 'pend', date: '2026-12-20', amount: 80, pending: true })],
  })
  expect(result).toBeNull()
  expect(db.transactions).toHaveLength(0)
  expect(db.plaidItems[0]).toMatchObject({ syncCursor: 'cB' })
})

test('a first sync of thousands of rows takes a handful of queries', async () => {
  const { db, run } = setup([], { cursor: null })
  const added = Array.from({ length: 3000 }, (_, i) =>
    plaidTxn({ transaction_id: `n${i}`, date: '2026-12-01', amount: i + 1, name: `Shop ${i}` })
  )
  expect(await run({ added })).toMatchObject({ added: 3000 })
  expect(db.transactions).toHaveLength(3000)
  expect(db.queries()).toBeLessThan(30)
})
