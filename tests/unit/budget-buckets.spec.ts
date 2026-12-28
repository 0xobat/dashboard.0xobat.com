import { test, expect } from '@playwright/test'
import type { AccountRole } from '@prisma/client'
import {
  bucketAllowed,
  bucketOf,
  bucketTarget,
  buildBuckets,
  buildRate,
  daysLeftIn,
  isUnused,
  landedState,
  movesOnce,
  spendTotals,
  transferCategories,
  type BucketCategoryInput,
  type MoveRow,
} from '../../lib/finance/budget-buckets'
import { bucketTransfersWhere } from '../../lib/finance/budget-month'
import { buildBudgetMonth, type BudgetGroupInput } from '../../lib/finance/budget'
import { CategoryPatchBody } from '../../lib/finance/api-schemas'

// Made-up figures throughout.

const cat = (
  c: Partial<BucketCategoryInput> & Pick<BucketCategoryInput, 'id' | 'type'>
): BucketCategoryInput => ({
  name: c.id,
  groupId: null,
  variability: null,
  bucket: null,
  rollover: false,
  excludeFromBudget: false,
  sortOrder: 0,
  isActive: true,
  ...c,
})

const groups: BudgetGroupInput[] = [
  { id: 'g-home', name: 'Home', type: 'PERSONAL', budgetLevel: 'GROUP', sortOrder: 1 },
]

const categories = [
  cat({ id: 'pay', type: 'INCOME' }),
  cat({ id: 'rent', type: 'FIXED', groupId: 'g-home', variability: 'FIXED' }),
  cat({ id: 'phone', type: 'FIXED', variability: 'FIXED' }),
  cat({ id: 'dining', type: 'PERSONAL', variability: 'FLEXIBLE' }),
  cat({ id: 'medical', type: 'PERSONAL', variability: 'NON_MONTHLY' }),
  cat({ id: 'ring', type: 'PERSONAL', variability: 'NON_MONTHLY', bucket: 'GOALS' }),
  cat({ id: 'vault', type: 'INVESTMENT', bucket: 'BUILD', sortOrder: 0 }),
  cat({ id: 'business', type: 'INVESTMENT', bucket: 'BUILD', sortOrder: 4 }),
  cat({ id: 'savings', type: 'INVESTMENT' }),
  cat({ id: 'move', type: 'TRANSFER' }),
]

const budgets = [
  { month: '2026-01', groupId: 'g-home', amount: 1500 },
  { month: '2026-01', categoryId: 'phone', amount: 40 },
  { month: '2026-01', categoryId: 'dining', amount: 300 },
  { month: '2026-02', categoryId: 'vault', amount: 500 },
  { month: '2026-02', categoryId: 'ring', amount: 200 },
]

function build(month: string, moved: { categoryId: string; amount: number }[] = []) {
  const actuals = [
    { categoryId: 'rent', amount: -1500 },
    { categoryId: 'dining', amount: -120 },
    { categoryId: 'medical', amount: -80 },
    // The month's own lines see the goal transfer too; it must not count twice.
    { categoryId: 'ring', amount: -200 },
  ]
  const { sections } = buildBudgetMonth({
    month,
    groups,
    categories,
    budgets,
    actuals,
    priorMonths: [],
  })
  return buildBuckets({ month, sections, groups, categories, budgets, moved })
}

test('a category uses its own bucket, else its type and variability', () => {
  const of = (id: string) => bucketOf(categories.find((c) => c.id === id)!)
  expect(of('phone')).toBe('FIXED')
  expect(of('dining')).toBe('SPENDING')
  expect(of('medical')).toBe('SPENDING')
  expect(of('ring')).toBe('GOALS')
  expect(of('vault')).toBe('BUILD')
  for (const off of ['pay', 'savings', 'move']) expect(of(off)).toBeNull()
  expect(bucketOf(cat({ id: 'x', type: 'PERSONAL', excludeFromBudget: true }))).toBeNull()
  expect(bucketOf(cat({ id: 'x', type: 'PERSONAL', bucket: 'FIXED' }))).toBe('FIXED')
})

test('income and transfers take no bucket; an investment is never spending', () => {
  expect(bucketAllowed('INCOME', 'BUILD')).toBe(false)
  expect(bucketAllowed('TRANSFER', 'GOALS')).toBe(false)
  expect(bucketAllowed('INVESTMENT', 'SPENDING')).toBe(false)
  expect(bucketAllowed('INVESTMENT', 'BUILD')).toBe(true)
  expect(bucketAllowed('PERSONAL', 'SPENDING')).toBe(true)
  expect(bucketAllowed('INCOME', null)).toBe(true)
})

test('four buckets in order, every line in exactly one', () => {
  const out = build('2026-02', [
    { categoryId: 'vault', amount: -500 },
    { categoryId: 'business', amount: -250 },
    { categoryId: 'ring', amount: -200 },
  ])
  expect(out.map((b) => [b.key, b.lines.map((l) => l.id)])).toEqual([
    ['FIXED', ['g-home', 'phone']],
    ['BUILD', ['vault', 'business']],
    ['GOALS', ['ring']],
    ['SPENDING', ['dining', 'medical']],
  ])
  expect(out.map((b) => [b.totals.actual, b.totals.budget])).toEqual([
    [1500, 1540],
    [750, 500],
    [200, 200],
    [200, 300],
  ])
  expect(out.map((b) => b.kind)).toEqual(['spend', 'transfer', 'transfer', 'spend'])
})

test('the Dashboard total is Fixed plus Spending; goals and Build stay out', () => {
  const out = build('2026-02', [
    { categoryId: 'vault', amount: -500 },
    { categoryId: 'ring', amount: -200 },
  ])
  expect(spendTotals(out)).toEqual({ budget: 1840, actual: 1700, rolloverIn: 0, remaining: 140 })
})

test('a month before the first target has landed money but no target', () => {
  const vault = build('2026-01', [{ categoryId: 'vault', amount: -500 }])[1]!.lines[0]!
  expect(vault).toMatchObject({ actual: 500, budget: 0, hasBudget: false })
  expect(landedState(vault)).toEqual({ done: true, landed: 500, due: 0, takenOut: 0 })
})

test('moves are net: a withdrawal offsets a transfer', () => {
  const ring = build('2026-02', [
    { categoryId: 'ring', amount: -250 },
    { categoryId: 'ring', amount: 300 },
  ])[2]!.lines[0]!
  expect(ring.actual).toBe(-50)
  expect(landedState(ring)).toEqual({ done: false, landed: 0, due: 200, takenOut: 50 })
})

test('a transfer line is done at its target, else the rest is due', () => {
  expect(landedState({ budget: 550, actual: 0 })).toMatchObject({ done: false, due: 550 })
  expect(landedState({ budget: 550, actual: 270 })).toMatchObject({ done: false, due: 280 })
  expect(landedState({ budget: 550, actual: 550 })).toMatchObject({ done: true, due: 0 })
  expect(landedState({ budget: 550, actual: 600 })).toMatchObject({ done: true, landed: 600 })
  expect(landedState({ budget: 0, actual: 0 })).toMatchObject({ done: false, due: 0 })
})

test('Build and Goals count rows flagged as transfers, but never hidden ones', () => {
  const where = bucketTransfersWhere('u', new Date(0), new Date(1), ['vault'])
  expect(where).not.toHaveProperty('isTransfer')
  expect(where).toMatchObject({ isExcluded: false, categoryId: { in: ['vault'] } })
})

test('a category inside a group budgeted as one line stays in that line', () => {
  const grouped = cat({ id: 'g', type: 'PERSONAL', groupId: 'g-home', bucket: 'GOALS' })
  expect(transferCategories(groups, [grouped])).toEqual([])
})

test('an archived transfer category shows only in months it moved money', () => {
  const old = [cat({ id: 'old', type: 'INVESTMENT', bucket: 'BUILD', isActive: false })]
  const run = (moved: { categoryId: string; amount: number }[]) =>
    buildBuckets({
      month: '2026-02',
      sections: [],
      groups,
      categories: old,
      budgets: [],
      moved,
    })[1]!.lines.length
  expect(run([])).toBe(0)
  expect(run([{ categoryId: 'old', amount: -10 }])).toBe(1)
})

test('build rate divides by budgeted income until actual pay passes it', () => {
  expect(buildRate(1300, { budget: 5650, actual: 0 })).toBeCloseTo(23.01, 2)
  expect(buildRate(800, { budget: 5000, actual: 2500 })).toBe(16)
  expect(buildRate(800, { budget: 5000, actual: 8000 })).toBe(10)
  expect(buildRate(800, { budget: 0, actual: 0 })).toBeNull()
})

test('days left: the rest of this month, all of a later one, none of a past one', () => {
  expect(daysLeftIn('2026-12', '2026-12-15')).toBe(16)
  expect(daysLeftIn('2026-12', '2026-12-31')).toBe(0)
  expect(daysLeftIn('2027-01', '2026-12-15')).toBe(31)
  expect(daysLeftIn('2026-11', '2026-12-15')).toBeNull()
})

test('a line is unused only with nothing budgeted, spent or carried', () => {
  const line = build('2026-01')[3]!.lines[0]!
  expect(isUnused({ ...line, budget: 0, actual: 0, rolloverIn: 0 })).toBe(true)
  expect(isUnused({ ...line, budget: 0, actual: 0, rolloverIn: -5 })).toBe(false)
  expect(isUnused(line)).toBe(false)
})

test('the API takes a bucket or null, and nothing else', () => {
  expect(CategoryPatchBody.safeParse({ bucket: 'GOALS' }).success).toBe(true)
  expect(CategoryPatchBody.safeParse({ bucket: null }).success).toBe(true)
  expect(CategoryPatchBody.safeParse({ bucket: 'SAVINGS' }).success).toBe(false)
})

test('a bucket header compares spending with budget plus rollover, as its rows do', () => {
  const totals = { budget: 1000, rolloverIn: 300, actual: 1200, remaining: 100 }
  expect(bucketTarget(totals)).toBe(1300)
  // Only a carry still has something to compare with; nothing at all has not.
  expect(bucketTarget({ ...totals, budget: 0 })).toBe(300)
  expect(bucketTarget({ ...totals, budget: 100, rolloverIn: -150 })).toBe(-50)
  expect(bucketTarget({ ...totals, budget: 0, rolloverIn: 0 })).toBeNull()
})

const roles = new Map<string, AccountRole>([
  ['chq', 'SPENDING'],
  ['sav', 'SAVINGS'],
  ['tfsa', 'INVESTMENT'],
])
const move = (day: string, accountId: string, amount: number, categoryId = 'vault'): MoveRow => ({
  date: new Date(`${day}T00:00:00Z`),
  accountId,
  categoryId,
  amount,
})
const landed = (rows: MoveRow[]) => 0 - movesOnce(rows, roles).reduce((s, r) => s + r.amount, 0)

test('both sides of one move filed under a Build line count once', () => {
  expect(landed([move('2026-02-10', 'chq', -500), move('2026-02-11', 'sav', 500)])).toBe(500)
  const vault = build(
    '2026-02',
    movesOnce([move('2026-02-10', 'chq', -500), move('2026-02-11', 'sav', 500)], roles)
  )[1]!.lines[0]!
  expect(landedState(vault)).toEqual({ done: true, landed: 500, due: 0, takenOut: 0 })
  // Money coming back out reads as taken out, once.
  expect(landed([move('2026-02-10', 'sav', -200), move('2026-02-10', 'chq', 200)])).toBe(-200)
  // Out and back again nets to nothing.
  expect(
    landed([
      move('2026-02-01', 'chq', -500),
      move('2026-02-01', 'sav', 500),
      move('2026-02-20', 'sav', -500),
      move('2026-02-20', 'chq', 500),
    ])
  ).toBe(0)
})

test('only a true pair is dropped: another amount, category, date or side stays', () => {
  const out = move('2026-02-10', 'chq', -500)
  for (const other of [
    move('2026-02-10', 'sav', 499),
    move('2026-02-10', 'sav', 500, 'business'),
    move('2026-02-20', 'sav', 500),
    move('2026-02-10', 'chq', 500),
  ]) {
    expect(movesOnce([out, other], roles)).toEqual([out, other])
  }
  // Between two saving accounts nothing new was put away.
  expect(landed([move('2026-02-10', 'sav', -500), move('2026-02-10', 'tfsa', 500)])).toBe(0)
  // One deposit pairs with one transfer, not two.
  expect(landed([out, move('2026-02-11', 'chq', -500), move('2026-02-11', 'sav', 500)])).toBe(1000)
})
