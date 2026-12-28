import { test, expect } from '@playwright/test'
import { deleteCategory } from '../../lib/finance/mutations'
import { resolveBudget } from '../../lib/finance/budget'
import { categoryMoveHint } from '../../lib/finance/category-move'
import { fakeTables, type Row } from './helpers/fake-tables'

// Made-up categories in memory: nothing connects.
const cat = (id: string, type = 'PERSONAL', over: Row = {}): Row => ({
  id,
  userId: 'u1',
  name: id,
  type,
  groupId: null,
  variability: null,
  bucket: null,
  excludeFromBudget: false,
  isActive: true,
  ...over,
})
const line = (month: string, categoryId: string, amount: number): Row => ({
  id: `${month}-${categoryId}`,
  userId: 'u1',
  month: new Date(`${month}-01T00:00:00Z`),
  categoryId,
  groupId: null,
  amount,
})
const txn = (id: string, categoryId: string, over: Row = {}): Row => ({
  id,
  userId: 'u1',
  categoryId,
  categorySource: 'USER',
  isTransfer: false,
  isExcluded: false,
  date: new Date('2026-12-05T00:00:00Z'),
  ...over,
})

function setup(over: Partial<Record<'transaction' | 'budget' | 'category', Row[]>> = {}) {
  return fakeTables({
    category: over.category ?? [
      cat('coffee'),
      cat('dining'),
      cat('stocks', 'INVESTMENT'),
      cat('transfer', 'TRANSFER'),
      cat('pay', 'INCOME'),
      cat('hidden', 'PERSONAL', { isActive: false }),
      cat('theirs', 'PERSONAL', { userId: 'u2' }),
    ],
    transaction: over.transaction ?? [
      txn('t1', 'coffee'),
      txn('t2', 'coffee'),
      txn('t3', 'dining'),
    ],
    budget: over.budget ?? [],
    categoryGroup: [{ id: 'one-line', userId: 'u1', budgetLevel: 'GROUP' }],
    categorizationRule: [{ id: 'r1', userId: 'u1', categoryId: 'coffee', pattern: 'sample cafe' }],
    recurringStream: [{ id: 's1', userId: 'u1', categoryId: 'coffee' }],
    goal: [{ id: 'g1', userId: 'u1', categoryId: 'coffee' }],
  })
}

test('deleting a category moves everything that uses it, then deletes it, with one audit row', async () => {
  const db = setup()
  expect(await deleteCategory('u1', 'coffee', 'dining', 'web')).toMatchObject({
    ok: true,
    result: { id: 'coffee', movedTo: 'dining', transactions: 2 },
  })
  expect(db.category.map((c) => c.id)).not.toContain('coffee')
  expect(db.transaction.map((t) => t.categoryId)).toEqual(['dining', 'dining', 'dining'])
  // Who filed the row does not change.
  expect(db.transaction[0]!.categorySource).toBe('USER')
  for (const table of [db.categorizationRule, db.recurringStream, db.goal]) {
    expect(table.map((r) => r.categoryId)).toEqual(['dining'])
  }
  expect(db.auditLog).toHaveLength(1)
  expect(db.auditLog[0]).toMatchObject({
    actor: 'web',
    tool: 'delete_category',
    entityId: 'coffee',
    before: {
      category: { name: 'coffee' },
      transactions: [{ id: 't1' }, { id: 't2' }],
      rules: [{ id: 'r1' }],
      recurringIds: ['s1'],
      goalIds: ['g1'],
    },
    after: { movedTo: 'dining' },
  })
  // The category is locked first, so nothing can be filed under it halfway.
  expect(db.raw[0]!.sql).toContain('FOR UPDATE')
})

test('a category with transactions is not deleted without a place to move them', async () => {
  const db = setup()
  expect(await deleteCategory('u1', 'coffee', null, 'web')).toMatchObject({
    ok: false,
    code: 'CATEGORY_IN_USE',
    details: { transactionCount: 2 },
  })
  for (const bad of ['coffee', 'theirs', 'hidden', 'nope']) {
    expect((await deleteCategory('u1', 'coffee', bad, 'web')).ok, bad).toBe(false)
  }
  expect(await deleteCategory('u1', 'theirs', null, 'web')).toMatchObject({ code: 'NOT_FOUND' })
  expect(db.category).toHaveLength(7)
  expect(db.transaction[0]!.categoryId).toBe('coffee')
  expect(db.auditLog).toHaveLength(0)
})

test('an empty category goes with its rules and budget lines, leaving nothing behind', async () => {
  const db = setup({ transaction: [], budget: [line('2026-01', 'coffee', 50)] })
  expect((await deleteCategory('u1', 'coffee', null, 'web')).ok).toBe(true)
  expect(db.budget).toHaveLength(0)
  expect(db.categorizationRule).toHaveLength(0)
  expect(db.recurringStream[0]!.categoryId).toBeNull()
  expect(db.goal[0]!.categoryId).toBeNull()
  expect(db.auditLog[0]).toMatchObject({
    before: { rules: [{ pattern: 'sample cafe' }], budgets: [{ month: '2026-01', amount: 50 }] },
  })
})

test('budgets add up in every month, carried-forward amounts included', async () => {
  const db = setup({
    budget: [
      line('2026-01', 'coffee', 50),
      line('2026-04', 'coffee', 80),
      line('2026-03', 'dining', 200),
      line('2026-06', 'dining', 0),
    ],
  })
  await deleteCategory('u1', 'coffee', 'dining', 'web')
  const after = db.budget.map((b) => ({
    month: (b.month as Date).toISOString().slice(0, 7),
    categoryId: b.categoryId as string,
    groupId: null,
    amount: Number(b.amount),
  }))
  const at = (month: string) => resolveBudget(after, month, 'category', 'dining')
  expect(
    ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-07'].map(at)
  ).toEqual([null, 50, 50, 250, 280, 280, 80])
  expect(after.every((b) => b.categoryId === 'dining')).toBe(true)
})

test('the transfer flag follows the new category only where the type calls for it', async () => {
  const to = async (from: string, target: string, isTransfer: boolean) => {
    const db = setup({ transaction: [txn('t1', from, { isTransfer })] })
    await deleteCategory('u1', from, target, 'web')
    return db
  }
  const filed = await to('coffee', 'transfer', false)
  expect(filed.transaction[0]!.isTransfer).toBe(true)
  // A goal cannot link to a transfer category.
  expect(filed.goal[0]!.categoryId).toBeNull()
  expect((await to('transfer', 'dining', true)).transaction[0]!.isTransfer).toBe(false)
  // A bank move filed under an investment category stays one.
  expect((await to('stocks', 'dining', true)).transaction[0]!.isTransfer).toBe(true)
})

test('a spending budget is not added to expected income', async () => {
  const db = setup({ budget: [line('2026-01', 'coffee', 50), line('2026-01', 'pay', 4000)] })
  await deleteCategory('u1', 'coffee', 'pay', 'web')
  expect(db.budget.map((b) => [b.categoryId, b.amount])).toEqual([['pay', 4000]])
})

/** The target's stored lines as the Budget screen resolves them. */
const resolved = (rows: Row[], id: string, months: string[]) => {
  const amounts = rows.map((b) => ({
    month: (b.month as Date).toISOString().slice(0, 7),
    categoryId: b.categoryId as string,
    amount: Number(b.amount),
  }))
  return months.map((m) => resolveBudget(amounts, m, 'category', id))
}
const inMonth = (id: string, month: string, over: Row = {}) =>
  txn(id, 'old', { date: new Date(`${month}-10T00:00:00Z`), ...over })

test('a hidden category adds its budget only in months it has counted rows in', async () => {
  const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-12', '2027-01']
  const run = async (own: Row[]) => {
    const db = setup({
      category: [cat('old', 'PERSONAL', { isActive: false }), cat('dining')],
      transaction: [
        inMonth('t1', '2026-02'),
        inMonth('t2', '2026-03'),
        // Neither of these counts, so neither brings a line back.
        inMonth('t3', '2026-05', { isExcluded: true }),
        inMonth('t4', '2026-05', { isTransfer: true }),
      ],
      budget: [line('2026-01', 'old', 300), ...own],
    })
    expect((await deleteCategory('u1', 'old', 'dining', 'web')).ok).toBe(true)
    return resolved(db.budget, 'dining', months)
  }
  expect(await run([line('2026-01', 'dining', 200)])).toEqual([200, 500, 500, 200, 200, 200, 200])
  expect(await run([line('2026-03', 'dining', 150), line('2026-04', 'dining', 90)])).toEqual([
    null,
    300,
    450,
    90,
    90,
    90,
    90,
  ])
})

test('a hidden category with no counted rows leaves the target budget alone', async () => {
  const own = line('2026-01', 'dining', 200)
  const db = setup({
    category: [cat('old', 'PERSONAL', { isActive: false }), cat('dining')],
    transaction: [],
    budget: [line('2026-01', 'old', 300), { ...own }],
  })
  await deleteCategory('u1', 'old', 'dining', 'web')
  expect(db.budget).toEqual([own])
})

test('a hidden Build category counts the months money moved, transfers included', async () => {
  const db = setup({
    category: [
      cat('old', 'INVESTMENT', { isActive: false, bucket: 'BUILD' }),
      cat('stocks', 'INVESTMENT', { bucket: 'BUILD' }),
    ],
    transaction: [inMonth('t1', '2026-02', { isTransfer: true })],
    budget: [line('2026-01', 'old', 300), line('2026-01', 'stocks', 100)],
  })
  await deleteCategory('u1', 'old', 'stocks', 'web')
  expect(resolved(db.budget, 'stocks', ['2026-01', '2026-02', '2026-03'])).toEqual([100, 400, 100])
})

test('amounts that never counted on their own line do not start counting', async () => {
  for (const over of [
    { excludeFromBudget: true },
    { groupId: 'one-line' },
    { type: 'INVESTMENT' },
  ]) {
    const db = setup({
      category: [cat('old', 'PERSONAL', over), cat('dining')],
      transaction: [inMonth('t1', '2026-02')],
      budget: [line('2026-01', 'old', 300), line('2026-01', 'dining', 200)],
    })
    await deleteCategory('u1', 'old', 'dining', 'web')
    expect(
      resolved(db.budget, 'dining', ['2026-01', '2026-02', '2026-12']),
      JSON.stringify(over)
    ).toEqual([200, 200, 200])
    // The audit row still holds what was dropped.
    expect(db.auditLog[0]).toMatchObject({ before: { budgets: [{ amount: 300 }] } })
  }
})

test('the delete dialog says what happens to the budget amounts', () => {
  const from = (over: Row = {}) =>
    ({ ...cat('coffee', 'PERSONAL', over), group: null }) as unknown as Parameters<
      typeof categoryMoveHint
    >[0]
  const moves = /budget amounts, recurring items and goal links move too/
  expect(categoryMoveHint(from(), 'FIXED')).toMatch(moves)
  // Nothing is claimed about the budget before a category is chosen.
  expect(categoryMoveHint(from(), null)).not.toContain('budget')
  expect(categoryMoveHint(from(), 'INCOME')).toMatch(/budget amounts are removed.*is income/)
  expect(categoryMoveHint(from(), 'TRANSFER')).toMatch(/budget amounts and goal links are removed/)
  expect(categoryMoveHint(from({ type: 'INCOME' }), 'PERSONAL')).toMatch(/removed.*is not income/)
  expect(categoryMoveHint(from({ isActive: false }), 'PERSONAL')).toMatch(/only for months/)
  expect(categoryMoveHint(from({ excludeFromBudget: true }), 'PERSONAL')).toMatch(
    /removed.*no budget line of its own/
  )
  expect(categoryMoveHint(from({ type: 'TRANSFER' }), 'PERSONAL')).not.toContain('budget')
})
