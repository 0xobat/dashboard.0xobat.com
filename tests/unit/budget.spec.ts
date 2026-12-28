import { test, expect } from '@playwright/test'
import {
  buildBudgetMonth,
  rolloverFor,
  paceFor,
  type BudgetCategoryInput,
  type BudgetGroupInput,
} from '../../lib/finance/budget'

const TORONTO = 'America/Toronto'

const groups: BudgetGroupInput[] = [
  { id: 'g-home', name: 'Home', type: 'FIXED', budgetLevel: 'CATEGORY', sortOrder: 1 },
  { id: 'g-food', name: 'Food', type: 'PERSONAL', budgetLevel: 'GROUP', sortOrder: 2 },
  { id: 'g-pay', name: 'Pay', type: 'INCOME', budgetLevel: 'CATEGORY', sortOrder: 0 },
]

const cat = (
  c: Partial<BudgetCategoryInput> & Pick<BudgetCategoryInput, 'id' | 'type'>
): BudgetCategoryInput => ({
  name: c.id,
  groupId: null,
  variability: null,
  rollover: false,
  excludeFromBudget: false,
  sortOrder: 0,
  ...c,
})

const categories: BudgetCategoryInput[] = [
  cat({ id: 'rent', type: 'FIXED', groupId: 'g-home', variability: 'FIXED' }),
  cat({ id: 'power', type: 'FIXED', groupId: 'g-home', variability: 'FIXED', sortOrder: 1 }),
  cat({ id: 'groceries', type: 'PERSONAL', groupId: 'g-food', variability: 'FLEXIBLE' }),
  cat({ id: 'cafe', type: 'PERSONAL', groupId: 'g-food', variability: 'FLEXIBLE' }),
  cat({ id: 'gifts', type: 'PERSONAL', variability: 'NON_MONTHLY', rollover: true }),
  cat({ id: 'salary', type: 'INCOME', groupId: 'g-pay' }),
  cat({ id: 'move', type: 'TRANSFER' }),
  cat({ id: 'etf', type: 'INVESTMENT' }),
  cat({ id: 'reimbursed', type: 'PERSONAL', excludeFromBudget: true }),
]

test('category-level groups give a line per category, group-level groups one line', () => {
  const m = buildBudgetMonth({
    month: '2026-03',
    groups,
    categories,
    budgets: [
      { month: '2026-03', categoryId: 'rent', amount: 1000 },
      { month: '2026-03', groupId: 'g-food', amount: 400 },
      { month: '2026-03', categoryId: 'salary', amount: 3000 },
    ],
    actuals: [
      { categoryId: 'rent', amount: -1000 },
      { categoryId: 'groceries', amount: -250 },
      { categoryId: 'cafe', amount: -60 },
      { categoryId: 'salary', amount: 3100 },
    ],
    priorMonths: [],
  })

  const fixed = m.sections.find((s) => s.key === 'FIXED')!
  expect(fixed.lines.map((l) => l.key)).toEqual(['cat:rent', 'cat:power'])
  expect(fixed.lines[0]).toMatchObject({ budget: 1000, actual: 1000, remaining: 0 })

  const flexible = m.sections.find((s) => s.key === 'FLEXIBLE')!
  expect(flexible.lines).toHaveLength(1)
  expect(flexible.lines[0]).toMatchObject({
    key: 'group:g-food',
    name: 'Food',
    budget: 400,
    actual: 310,
    remaining: 90,
  })

  const income = m.sections.find((s) => s.key === 'INCOME')!
  expect(income.lines[0]).toMatchObject({
    key: 'cat:salary',
    budget: 3000,
    actual: 3100,
    remaining: -100,
  })
  expect(m.income).toMatchObject({ budget: 3000, actual: 3100 })
  expect(m.expense).toMatchObject({ budget: 1400, actual: 1310 })
})

test('transfer, investment and excluded categories are not budgeted', () => {
  const m = buildBudgetMonth({
    month: '2026-03',
    groups,
    categories,
    budgets: [],
    actuals: [],
    priorMonths: [],
  })
  const keys = m.sections.flatMap((s) => s.lines.map((l) => l.key))
  expect(keys).not.toContain('cat:move')
  expect(keys).not.toContain('cat:etf')
  expect(keys).not.toContain('cat:reimbursed')
  expect(m.sections.map((s) => s.key)).toEqual(['INCOME', 'FIXED', 'FLEXIBLE', 'NON_MONTHLY'])
})

test('rollover carries a positive chain from the first budgeted month', () => {
  const m = buildBudgetMonth({
    month: '2026-04',
    groups,
    categories,
    budgets: [
      { month: '2026-02', categoryId: 'gifts', amount: 100 },
      { month: '2026-03', categoryId: 'gifts', amount: 100 },
      { month: '2026-04', categoryId: 'gifts', amount: 100 },
    ],
    actuals: [{ categoryId: 'gifts', amount: -50 }],
    priorMonths: [
      { month: '2026-01', categoryId: 'gifts', amount: -999 },
      { month: '2026-02', categoryId: 'gifts', amount: -30 },
      { month: '2026-03', categoryId: 'gifts', amount: -20 },
    ],
  })
  const line = m.sections.find((s) => s.key === 'NON_MONTHLY')!.lines[0]!
  // Jan is before the first budget line, so it is ignored: (100−30) + (100−20) = 150
  expect(line).toMatchObject({ rolloverIn: 150, budget: 100, actual: 50, remaining: 200 })
})

test('rollover carries a negative chain too', () => {
  expect(
    rolloverFor([
      { month: '2026-01', budget: 100, spent: 180 },
      { month: '2026-02', budget: 100, spent: 90 },
    ])
  ).toBe(-70)
  expect(rolloverFor([{ month: '2026-01', budget: null, spent: 50 }])).toBe(0)
  expect(
    rolloverFor([
      { month: '2026-01', budget: 100, spent: 0 },
      { month: '2026-02', budget: null, spent: 40 },
    ])
  ).toBe(60)
})

test('pace on day 15 of a 30-day month', () => {
  const today = new Date('2026-04-15T12:00:00Z')
  expect(paceFor({ budget: 300, spent: 160, today, month: '2026-04', timeZone: TORONTO })).toEqual({
    expected: 150,
    status: 'ahead',
  })
  expect(paceFor({ budget: 300, spent: 150, today, month: '2026-04', timeZone: TORONTO })).toEqual({
    expected: 150,
    status: 'on-pace',
  })
})

test('past months show no pace', () => {
  const today = new Date('2026-04-15T12:00:00Z')
  expect(paceFor({ budget: 300, spent: 10, today, month: '2026-03', timeZone: TORONTO })).toEqual({
    expected: null,
    status: null,
  })
})

const lineOf = (m: ReturnType<typeof buildBudgetMonth>, key: string) =>
  m.sections.flatMap((s) => s.lines).find((l) => l.key === key)!

test('budget carries forward to later months, not earlier ones', () => {
  const budgets = [{ month: '2026-11', categoryId: 'rent', amount: 1730 }]
  const build = (month: string) =>
    buildBudgetMonth({ month, groups, categories, budgets, actuals: [], priorMonths: [] })
  expect(lineOf(build('2026-12'), 'cat:rent')).toMatchObject({ budget: 1730, hasBudget: true })
  expect(lineOf(build('2026-10'), 'cat:rent')).toMatchObject({ budget: 0, hasBudget: false })
})

test('a later row replaces the carried budget', () => {
  const m = buildBudgetMonth({
    month: '2026-04',
    groups,
    categories,
    budgets: [
      { month: '2026-01', categoryId: 'rent', amount: 100 },
      { month: '2026-03', categoryId: 'rent', amount: 0 },
    ],
    actuals: [],
    priorMonths: [],
  })
  expect(lineOf(m, 'cat:rent')).toMatchObject({ budget: 0, hasBudget: true })
})

test('group and income lines carry forward', () => {
  const m = buildBudgetMonth({
    month: '2026-05',
    groups,
    categories,
    budgets: [
      { month: '2026-01', groupId: 'g-food', amount: 400 },
      { month: '2026-01', categoryId: 'salary', amount: 5000 },
    ],
    actuals: [],
    priorMonths: [],
  })
  expect(lineOf(m, 'group:g-food')).toMatchObject({ budget: 400, hasBudget: true })
  expect(lineOf(m, 'cat:salary')).toMatchObject({ budget: 5000, hasBudget: true })
})

test('rollover resets each January', () => {
  const m = buildBudgetMonth({
    month: '2026-02',
    groups,
    categories,
    budgets: [{ month: '2025-11', categoryId: 'gifts', amount: 100 }],
    actuals: [],
    priorMonths: [
      { month: '2025-11', categoryId: 'gifts', amount: -300 },
      { month: '2025-12', categoryId: 'gifts', amount: -0 },
      { month: '2026-01', categoryId: 'gifts', amount: -40 },
    ],
  })
  // Only Jan 2026 counts: 100 − 40 = 60
  expect(lineOf(m, 'cat:gifts')).toMatchObject({ rolloverIn: 60, budget: 100 })
})

test('rollover uses carried budgets', () => {
  const m = buildBudgetMonth({
    month: '2026-04',
    groups,
    categories,
    budgets: [{ month: '2026-02', categoryId: 'gifts', amount: 100 }],
    actuals: [],
    priorMonths: [
      { month: '2026-02', categoryId: 'gifts', amount: -30 },
      { month: '2026-03', categoryId: 'gifts', amount: -20 },
    ],
  })
  expect(lineOf(m, 'cat:gifts')).toMatchObject({ rolloverIn: 150, budget: 100 })
})

test('rollover starts at a mid-year first budget', () => {
  const m = buildBudgetMonth({
    month: '2026-07',
    groups,
    categories,
    budgets: [{ month: '2026-06', categoryId: 'gifts', amount: 50 }],
    actuals: [],
    priorMonths: [
      { month: '2026-03', categoryId: 'gifts', amount: -999 },
      { month: '2026-06', categoryId: 'gifts', amount: -10 },
    ],
  })
  expect(lineOf(m, 'cat:gifts')).toMatchObject({ rolloverIn: 40 })
})

test('an overspent December does not carry into January', () => {
  const m = buildBudgetMonth({
    month: '2026-01',
    groups,
    categories,
    budgets: [{ month: '2025-10', categoryId: 'gifts', amount: 100 }],
    actuals: [],
    priorMonths: [
      { month: '2025-10', categoryId: 'gifts', amount: -300 },
      { month: '2025-11', categoryId: 'gifts', amount: -50 },
      { month: '2025-12', categoryId: 'gifts', amount: -50 },
    ],
  })
  expect(lineOf(m, 'cat:gifts')).toMatchObject({ budget: 100, hasBudget: true, rolloverIn: 0 })
})
