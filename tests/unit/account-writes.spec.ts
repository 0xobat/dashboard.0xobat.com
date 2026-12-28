import { test, expect } from '@playwright/test'
import {
  accountRemoval,
  createAccount,
  removeAccount,
  setCountsAsRunway,
  updateAccount,
  type AccountPatch,
} from '../../lib/finance/account-mutations'
import { isOpenInMonth } from '../../lib/finance/account-types'
import { ACCOUNT_CURRENCIES } from '../../lib/finance/currency'
import { fakeTables, type Row } from './helpers/fake-tables'

// Made-up accounts in memory: nothing connects.
const day = (d: string) => new Date(`${d}T00:00:00Z`)
const account = (over: Row = {}): Row => ({
  id: 'acc-1',
  userId: 'u1',
  name: 'Sample savings',
  type: 'CASH',
  subtype: null,
  institution: null,
  currency: 'CAD',
  isActive: true,
  closedAt: null,
  sortOrder: 1,
  tracksCashflow: false,
  countsAsRunway: true,
  role: 'SPENDING',
  ...over,
})
const txn = (id: string, date: string, over: Row = {}): Row => ({
  id,
  userId: 'u1',
  accountId: 'acc-1',
  date: day(date),
  isExcluded: false,
  ...over,
})
const review = (month: string, status = 'REVIEWED'): Row => ({
  id: month,
  userId: 'u1',
  month: day(`${month}-01`),
  status,
})

const setup = (over: Record<string, Row[]> = {}) =>
  fakeTables({
    account: over.account ?? [account()],
    transaction: over.transaction ?? [],
    nWSnapshot: over.nWSnapshot ?? [],
    accountBalanceDay: [],
    importBatch: [],
    plaidAccount: over.plaidAccount ?? [],
    plaidItem: over.plaidItem ?? [],
    monthlyReview: over.monthlyReview ?? [],
    recurringStream: over.recurringStream ?? [],
    settings: over.settings ?? [],
    categorizationRule: over.categorizationRule ?? [],
    goalAccount: [],
  })

test('an edit writes only the fields the form has', async () => {
  const db = setup()
  for (const extra of [
    { userId: 'u2' },
    { currency: 'JPY' },
    { currency: 'usd' },
    { cutoverDate: '2026-01-01' },
    { closedAt: null },
    { transactions: { deleteMany: {} } },
    { role: 'NOPE' },
    { name: '  ' },
  ]) {
    const out = await updateAccount('u1', 'acc-1', { name: 'New', ...extra } as AccountPatch, 'web')
    expect(out, JSON.stringify(extra)).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
  }
  expect(db.account[0]).toMatchObject({ name: 'Sample savings', userId: 'u1', currency: 'CAD' })
  expect(db.auditLog).toHaveLength(0)

  expect((await updateAccount('u1', 'acc-1', { name: ' New ', subtype: null }, 'web')).ok).toBe(
    true
  )
  expect(db.account[0]!.name).toBe('New')
  expect(db.auditLog[0]).toMatchObject({
    actor: 'web',
    tool: 'update_account',
    entityId: 'acc-1',
    before: { name: 'Sample savings' },
    after: { name: 'New' },
  })
  expect(await updateAccount('u2', 'acc-1', { name: 'Theirs' }, 'web')).toMatchObject({
    code: 'NOT_FOUND',
  })
})

test('a hand-made account takes one of the currencies the app converts', async () => {
  const db = setup()
  expect(
    // What a client could send, whatever the form offers.
    await createAccount('u1', { name: 'Cash', type: 'CASH', currency: 'XAU' } as never, 'web')
  ).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
  expect(db.account).toHaveLength(1)
  const made = await createAccount('u1', { name: 'US cash', type: 'CASH', currency: 'USD' }, 'web')
  expect(made).toMatchObject({ ok: true, result: { currency: 'USD' } })
  expect(ACCOUNT_CURRENCIES).toEqual(['CAD', 'USD', 'EUR', 'GBP'])

  expect((await updateAccount('u1', 'acc-1', { currency: 'EUR' }, 'web')).ok).toBe(true)
  expect(db.account[0]!.currency).toBe('EUR')
  expect(db.auditLog.at(-1)).toMatchObject({
    before: { currency: 'CAD' },
    after: { currency: 'EUR' },
  })
})

test('a bank-linked account keeps the currency its bank reports', async () => {
  const db = setup({
    account: [account({ currency: 'USD' })],
    plaidAccount: [{ id: 'pa-1', accountId: 'acc-1', isActive: true }],
  })
  expect(await updateAccount('u1', 'acc-1', { currency: 'CAD' }, 'web')).toMatchObject({
    ok: false,
    code: 'INVALID_INPUT',
  })
  expect(db.account[0]!.currency).toBe('USD')
  // The form may send the currency it was given back with another change.
  expect((await updateAccount('u1', 'acc-1', { name: 'US', currency: 'USD' }, 'web')).ok).toBe(true)
})

test('a closed account is not switched back on from the list', async () => {
  const db = setup({ account: [account({ isActive: false, closedAt: day('2026-03-31') })] })
  expect((await updateAccount('u1', 'acc-1', { isActive: true }, 'web')).ok).toBe(false)
  expect(db.account[0]!.isActive).toBe(false)
  expect((await updateAccount('u1', 'acc-1', { name: 'Old savings' }, 'web')).ok).toBe(true)
})

test('creating an account and counting it as runway leave audit rows', async () => {
  const db = setup()
  const made = await createAccount('u1', { name: 'Cash box', type: 'CASH' }, 'web')
  expect(made.ok).toBe(true)
  expect((await setCountsAsRunway('u1', 'acc-1', false, 'web')).ok).toBe(true)
  expect(db.account[0]!.countsAsRunway).toBe(false)
  expect(db.auditLog.map((a) => a.tool)).toEqual(['create_account', 'set_counts_as_runway'])
  expect(db.auditLog[1]).toMatchObject({
    before: { countsAsRunway: true },
    after: { countsAsRunway: false },
  })
})

test('deleting an account keeps every reviewed month and stops it counting after them', async () => {
  const db = setup({
    transaction: [
      txn('kept', '2026-10-31'),
      txn('open', '2026-11-01'),
      txn('late', '2026-12-05'),
      txn('already', '2026-12-06', { isExcluded: true }),
      txn('other', '2026-12-06', { accountId: 'acc-2' }),
    ],
    nWSnapshot: [
      { id: 's1', accountId: 'acc-1', account: { userId: 'u1' }, month: '2026-10', balance: 100 },
      { id: 's2', accountId: 'acc-1', account: { userId: 'u1' }, month: '2026-11', balance: 120 },
    ],
    monthlyReview: [review('2026-09'), review('2026-10'), review('2026-11', 'OPEN')],
    recurringStream: [{ id: 'r1', userId: 'u1', accountId: 'acc-1', status: 'ACTIVE' }],
    settings: [{ userId: 'u1', chequingAccountId: 'acc-1' }],
  })
  expect(await accountRemoval('u1', 'acc-1')).toEqual({
    kind: 'close',
    keptThrough: '2026-10',
    reviewed: true,
    excluding: 2,
  })
  const out = await removeAccount('u1', 'acc-1', 'web')
  expect(out).toMatchObject({ ok: true, result: { deleted: false, closedAt: '2026-10-31' } })

  // Nothing is erased.
  expect(db.transaction).toHaveLength(5)
  expect(db.nWSnapshot).toHaveLength(2)
  expect(db.transaction.filter((t) => t.isExcluded).map((t) => t.id)).toEqual([
    'open',
    'late',
    'already',
  ])
  const closed = db.account[0]!
  expect(closed.isActive).toBe(false)
  expect(isOpenInMonth(closed.closedAt as Date, '2026-10')).toBe(true)
  expect(isOpenInMonth(closed.closedAt as Date, '2026-11')).toBe(false)
  // Settings and bills that pointed at it let go.
  expect(db.settings[0]!.chequingAccountId).toBeNull()
  expect(db.recurringStream[0]!.status).toBe('IGNORED')
  // Enough to put it back: the rows excluded here, not the one already out.
  expect(db.auditLog[0]).toMatchObject({
    tool: 'close_account',
    before: { isActive: true, closedAt: null },
    after: { closedAt: '2026-10-31', excludedIds: ['open', 'late'] },
  })
  // No review can be marked halfway: the months' locks are held.
  const locked = db.raw.flatMap((r) => r.values)
  expect(locked).toContain('month-balances:u1:2026-10')
  expect(locked).toContain('month-balances:u1:2026-11')
})

test('with nothing reviewed yet the account counts in no month from the first one', async () => {
  const db = setup({ transaction: [txn('t1', '2025-01-03'), txn('t0', '2024-12-31')] })
  // The confirmation is told no review stands behind the month, so it names none.
  expect(await accountRemoval('u1', 'acc-1')).toMatchObject({ kind: 'close', reviewed: false })
  await removeAccount('u1', 'acc-1', 'web')
  expect((db.account[0]!.closedAt as Date).toISOString().slice(0, 10)).toBe('2024-12-31')
  expect(db.transaction.map((t) => t.isExcluded)).toEqual([true, false])
})

test('an account closed earlier keeps its own closing day', async () => {
  const db = setup({
    account: [account({ closedAt: day('2026-03-31') })],
    transaction: [txn('t1', '2026-11-03')],
    monthlyReview: [review('2026-10')],
  })
  await removeAccount('u1', 'acc-1', 'web')
  expect((db.account[0]!.closedAt as Date).toISOString().slice(0, 10)).toBe('2026-03-31')
})

test('an account with no history at all is deleted, with an audit row', async () => {
  const db = setup({
    categorizationRule: [{ id: 'rule-1', userId: 'u1', accountId: 'acc-1' }],
  })
  expect(await accountRemoval('u1', 'acc-1')).toEqual({ kind: 'delete' })
  expect(await removeAccount('u1', 'acc-1', 'web')).toMatchObject({ result: { deleted: true } })
  expect(db.account).toHaveLength(0)
  expect(db.auditLog[0]).toMatchObject({
    tool: 'delete_account',
    before: { name: 'Sample savings', ruleIds: ['rule-1'] },
  })
})

test('a bank-linked account is refused until the bank is disconnected', async () => {
  const db = setup({
    plaidAccount: [
      {
        id: 'p1',
        accountId: 'acc-1',
        account: { userId: 'u1' },
        plaidItem: { institutionName: 'Sample Bank' },
      },
    ],
  })
  expect(await accountRemoval('u1', 'acc-1')).toEqual({
    kind: 'linked',
    institutions: ['Sample Bank'],
  })
  expect((await removeAccount('u1', 'acc-1', 'web')).ok).toBe(false)
  expect(db.account[0]!.isActive).toBe(true)
  expect(await removeAccount('u2', 'acc-1', 'web')).toMatchObject({ code: 'NOT_FOUND' })
})
