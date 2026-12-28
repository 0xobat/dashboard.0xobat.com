import { test, expect } from '@playwright/test'
import { addMonths } from '../../lib/finance/budget'
import { MonthCloseBlockedError } from '../../lib/finance/month-close'
import { monthEnd } from '../../lib/import/net-worth'
import {
  lastFinishedMonth,
  loadMonthlyReview,
  markReviewed,
  saveReviewNotes,
} from '../../lib/finance/review'
import { fakeTables, type Row } from './helpers/fake-tables'

const TORONTO = 'America/Toronto'

/**
 * Marking a month reviewed, run whole against in-memory tables: the close, its
 * balances, the saved figures and the audit row. Every figure is made up.
 */

const MONTH = lastFinishedMonth(TORONTO)
const BEFORE = addMonths(MONTH, -1)
const day = (d: string) => new Date(`${d}T00:00:00Z`)

/** A linked chequing account and a savings account kept by hand. */
function household(over: { status?: string; savingsBalance?: number | null } = {}) {
  const account = [
    { id: 'chq', name: 'Chequing' },
    { id: 'sav', name: 'Savings' },
  ].map((a) => ({
    ...a,
    userId: 'u1',
    type: 'CASH',
    role: 'SPENDING',
    currency: 'CAD',
    isActive: true,
    closedAt: null,
    createdAt: day('2024-01-01'),
  }))
  const now = new Date()
  const plaidAccount = {
    plaidItemId: 'i1',
    accountId: 'chq',
    isActive: true,
    type: 'depository',
    balanceCurrent: 950,
    balanceLastUpdated: now,
  }
  const category = [
    { id: 'pay', name: 'Salary', type: 'INCOME' },
    { id: 'food', name: 'Groceries', type: 'PERSONAL' },
  ].map((c) => ({ ...c, userId: 'u1', isActive: true }))
  const txn = (id: string, amount: number, categoryId: string, extra: Row = {}): Row => ({
    id,
    userId: 'u1',
    accountId: 'chq',
    date: day(`${MONTH}-10`),
    amount,
    categoryId,
    isTransfer: false,
    isExcluded: false,
    importBatchId: null,
    ...extra,
  })
  const snapshot = (accountId: string, month: string, balance: number): Row => ({
    id: `${accountId}-${month}`,
    userId: 'u1',
    accountId,
    month,
    balance,
    notes: null,
    updatedAt: day(`${MONTH}-01`),
  })
  const savings = over.savingsBalance === undefined ? 100 : over.savingsBalance
  return fakeTables(
    {
      account,
      category,
      categoryGroup: [] as Row[],
      plaidItem: [
        {
          id: 'i1',
          userId: 'u1',
          institutionName: 'Bank A',
          status: over.status ?? 'ACTIVE',
          lastSyncedAt: now,
        },
      ] as Row[],
      accountBalanceDay: [
        { userId: 'u1', accountId: 'chq', day: day(monthEnd(MONTH)), balance: 900 },
      ] as Row[],
      nWSnapshot: [
        snapshot('chq', BEFORE, 500),
        snapshot('sav', BEFORE, 100),
        ...(savings === null ? [] : [snapshot('sav', MONTH, savings)]),
      ],
      transaction: [
        txn('t1', 3000, 'pay'),
        txn('t2', -200, 'food'),
        // Neither is in any report: a staged import and another user's row.
        txn('t3', -999, 'food', { importBatchId: 'b1' }),
        txn('t4', -999, 'food', { userId: 'u2' }),
      ],
      monthlyReview: [] as Row[],
      budget: [] as Row[],
      goal: [] as Row[],
      fxRate: [] as Row[],
      businessSnapshot: [] as Row[],
    },
    {
      account: (a) => ({ plaidAccounts: a.id === 'chq' ? [plaidAccount] : [] }),
      plaidItem: () => ({ plaidAccounts: [plaidAccount] }),
      nWSnapshot: (s) => ({ account: account.find((a) => a.id === s.accountId) }),
      transaction: (t) => ({
        category: category.find((c) => c.id === t.categoryId) ?? null,
        importBatch: t.importBatchId ? { status: 'STAGED' } : null,
      }),
    }
  )
}

const savedFor = (rows: Row[], accountId: string) =>
  rows.find((s) => s.accountId === accountId && s.month === MONTH)

test('marking a month closes its balances first, so the saved net worth counts them', async () => {
  const db = household()
  const preview = await loadMonthlyReview('u1', MONTH)
  expect(preview).toMatchObject({ reviewed: false, saved: false })
  // Looking does not write.
  expect(savedFor(db.nWSnapshot, 'chq')).toBeUndefined()

  const { auditId } = await markReviewed('u1', MONTH, ' Quiet month ', {}, 'web')
  // Plaid's balance on the month's last day, not the one from today.
  expect(savedFor(db.nWSnapshot, 'chq')).toMatchObject({
    userId: 'u1',
    balance: 900,
    notes: expect.stringMatching(/^Month close:/),
  })
  expect(savedFor(db.nWSnapshot, 'sav')).toMatchObject({ balance: 100, notes: null })

  expect(db.monthlyReview).toHaveLength(1)
  expect(db.monthlyReview[0]).toMatchObject({
    userId: 'u1',
    month: day(`${MONTH}-01`),
    status: 'REVIEWED',
    notes: 'Quiet month',
    figures: {
      netWorth: { start: 600, end: 1000, change: 400 },
      totals: { thisMonth: { income: 3000 } },
      topCategories: [{ name: 'Groceries', amount: 200 }],
    },
  })
  // What the walkthrough showed is what was saved.
  expect(db.monthlyReview[0]!.figures).toEqual(preview.figures)
  expect(db.auditLog).toHaveLength(1)
  expect(db.auditLog[0]).toMatchObject({
    id: auditId,
    actor: 'web',
    tool: 'mark_month_reviewed',
    entityId: MONTH,
    after: { status: 'REVIEWED', balancesClosed: [{ accountId: 'chq', balance: 900 }] },
  })
  // The month's lock is taken before anything is read or written.
  expect(db.raw[0]).toMatchObject({
    sql: expect.stringContaining('pg_advisory_xact_lock'),
    values: [`month-balances:u1:${MONTH}`],
  })
})

test('a broken connection or a missing balance blocks the close and writes nothing', async () => {
  for (const [over, blocker] of [
    [{ status: 'REAUTH_REQUIRED' }, { id: 'i1' }],
    [{ savingsBalance: null }, { id: 'sav' }],
  ] as const) {
    const db = household(over)
    const error = await markReviewed('u1', MONTH, 'x', {}, 'web').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(MonthCloseBlockedError)
    expect((error as MonthCloseBlockedError).blockers).toMatchObject([blocker])
    expect(savedFor(db.nWSnapshot, 'chq')).toBeUndefined()
    expect(db.monthlyReview).toEqual([])
    expect(db.auditLog).toEqual([])
  }
})

test('a review that cannot be saved leaves no closed balance behind', async () => {
  const db = household()
  Object.assign(db.db.monthlyReview as object, {
    upsert: async () => {
      throw new Error('save failed')
    },
  })
  await expect(markReviewed('u1', MONTH, 'x', {}, 'web')).rejects.toThrow('save failed')
  expect(savedFor(db.nWSnapshot, 'chq')).toBeUndefined()
  expect(db.auditLog).toEqual([])
})

test('a reviewed month keeps its figures until it is recalculated, and its balances then too', async () => {
  const db = household()
  await markReviewed('u1', MONTH, 'First', {}, 'web')
  const figures = structuredClone(db.monthlyReview[0]!.figures)
  // A late charge lands, and the bank's record of the last day changes.
  db.transaction.push({ ...db.transaction[1]!, id: 't5', amount: -50 })
  db.accountBalanceDay[0]!.balance = 1

  // Saving new notes is not a recalculation.
  await markReviewed('u1', MONTH, 'Second', {}, 'web')
  expect(db.monthlyReview[0]).toMatchObject({ notes: 'Second', figures })
  expect((await loadMonthlyReview('u1', MONTH)).figures).toEqual(figures)

  await markReviewed('u1', MONTH, undefined, { recalculate: true }, 'web')
  expect(db.monthlyReview[0]).toMatchObject({
    notes: 'Second',
    figures: { topCategories: [{ name: 'Groceries', amount: 250 }], netWorth: { end: 1000 } },
  })
  expect(savedFor(db.nWSnapshot, 'chq')!.balance).toBe(900)
})

test('saving notes neither reviews a month nor reopens one', async () => {
  const db = household()
  await saveReviewNotes('u1', MONTH, ' Draft ', 'claude')
  expect(db.monthlyReview[0]).toMatchObject({ status: 'OPEN', notes: 'Draft' })
  await markReviewed('u1', MONTH, undefined, {}, 'web')
  await saveReviewNotes('u1', MONTH, '', 'claude')
  expect(db.monthlyReview).toHaveLength(1)
  expect(db.monthlyReview[0]).toMatchObject({ status: 'REVIEWED', notes: null })
  expect(db.auditLog.map((a) => a.tool)).toEqual([
    'save_review_notes',
    'mark_month_reviewed',
    'save_review_notes',
  ])
})

test('only a finished month can be reviewed', async () => {
  const db = household()
  for (const month of [addMonths(MONTH, 1), '2024-12', '2026-13']) {
    await expect(markReviewed('u1', month, '', {}, 'web'), month).rejects.toThrow()
  }
  expect(db.monthlyReview).toEqual([])
})
