import { test, expect } from '@playwright/test'
import type { CategoryType } from '@prisma/client'
import {
  archivedCategories,
  buildBudgetMonth,
  categorySections,
  selectBudgetCategories,
  type BudgetCategoryInput,
  type BudgetGroupInput,
} from '../../lib/finance/budget'
import { cashflowTotals, type CashflowRow } from '../../lib/finance/cashflow'

// Made-up figures throughout. One source of truth: Budget, the weekly
// allowance and the monthly review pick their categories with
// selectBudgetCategories, so a counted row on a hidden category is summed by
// Budget exactly as Reports sums it.

type Group = BudgetGroupInput & { isActive: boolean }
type Category = BudgetCategoryInput & { isActive: boolean }

const groups: Group[] = [
  {
    id: 'g-home',
    name: 'Home',
    type: 'FIXED',
    budgetLevel: 'CATEGORY',
    sortOrder: 1,
    isActive: true,
  },
  {
    id: 'g-food',
    name: 'Food',
    type: 'PERSONAL',
    budgetLevel: 'GROUP',
    sortOrder: 2,
    isActive: true,
  },
  {
    id: 'g-old',
    name: 'Old',
    type: 'PERSONAL',
    budgetLevel: 'GROUP',
    sortOrder: 3,
    isActive: false,
  },
  {
    id: 'g-pay',
    name: 'Pay',
    type: 'INCOME',
    budgetLevel: 'CATEGORY',
    sortOrder: 0,
    isActive: true,
  },
]

const cat = (c: Partial<Category> & Pick<Category, 'id' | 'type'>): Category => ({
  name: c.id,
  groupId: null,
  variability: null,
  rollover: false,
  excludeFromBudget: false,
  sortOrder: 0,
  isActive: true,
  ...c,
})

const categories: Category[] = [
  cat({ id: 'rent', type: 'FIXED', groupId: 'g-home', variability: 'FIXED' }),
  cat({ id: 'groceries', type: 'PERSONAL', groupId: 'g-food', variability: 'FLEXIBLE' }),
  // Retired, still holding counted rows from before it was hidden.
  cat({ id: 'dining-out', type: 'PERSONAL', variability: 'FLEXIBLE', isActive: false }),
  cat({
    id: 'old-hobby',
    type: 'PERSONAL',
    groupId: 'g-old',
    variability: 'FLEXIBLE',
    isActive: false,
  }),
  // Retired with nothing in the window.
  cat({ id: 'old-unused', type: 'PERSONAL', variability: 'FLEXIBLE', isActive: false }),
  cat({ id: 'salary', type: 'INCOME', groupId: 'g-pay' }),
  cat({ id: 'move', type: 'TRANSFER' }),
]

const typeOf = new Map<string, CategoryType>(categories.map((c) => [c.id, c.type]))

const row = (categoryId: string, amount: number, isTransfer = false): CashflowRow => ({
  date: new Date('2026-11-10T00:00:00Z'),
  amount,
  categoryId,
  categoryType: typeOf.get(categoryId)!,
  isTransfer,
})

const rows: CashflowRow[] = [
  row('rent', -1500),
  row('groceries', -320.4),
  row('groceries', 20.1), // a refund
  row('dining-out', -88.25),
  row('old-hobby', -45),
  row('salary', 4000),
  row('move', -500, true),
]

const actualsOf = (rs: CashflowRow[]) => {
  const sums = new Map<string, number>()
  for (const r of rs) {
    if (r.isTransfer || !r.categoryId) continue
    sums.set(r.categoryId, (sums.get(r.categoryId) ?? 0) + r.amount)
  }
  return [...sums].map(([categoryId, amount]) => ({ categoryId, amount }))
}

const usedIds = rows.filter((r) => !r.isTransfer).map((r) => r.categoryId!)

test('a hidden category with counted rows in the window is kept; one without is dropped', () => {
  const picked = selectBudgetCategories(groups, categories, usedIds)
  const ids = picked.categories.map((c) => c.id)
  expect(ids).toContain('dining-out')
  expect(ids).toContain('old-hobby')
  expect(ids).not.toContain('old-unused')
  // Every active category stays, used or not.
  expect(ids).toContain('rent')
  expect(ids).toContain('move')
})

test('a hidden group is kept only for a hidden category it holds that has rows', () => {
  expect(selectBudgetCategories(groups, categories, usedIds).groups.map((g) => g.id)).toEqual([
    'g-home',
    'g-food',
    'g-old',
    'g-pay',
  ])
  expect(
    selectBudgetCategories(groups, categories, ['rent']).groups.map((g) => g.id)
  ).not.toContain('g-old')
})

test('budget expense actual equals the reports spending total, hidden categories included', () => {
  const picked = selectBudgetCategories(groups, categories, usedIds)
  const month = buildBudgetMonth({
    month: '2026-11',
    groups: picked.groups,
    categories: picked.categories,
    budgets: [],
    actuals: actualsOf(rows),
    priorMonths: [],
  })
  const reports = cashflowTotals(rows)
  expect(reports.expense).toBe(1933.55)
  expect(month.expense.actual).toBe(reports.expense)
  expect(month.income.actual).toBe(reports.income)

  // The hidden category shows as its own flexible line.
  const flexible = month.sections.find((s) => s.key === 'FLEXIBLE')!
  expect(flexible.lines.map((l) => l.key)).toContain('cat:dining-out')
  expect(flexible.lines.find((l) => l.key === 'cat:dining-out')!.actual).toBe(88.25)
})

test('active categories alone would drop the hidden rows (the old behaviour)', () => {
  const month = buildBudgetMonth({
    month: '2026-11',
    groups: groups.filter((g) => g.isActive),
    categories: categories.filter((c) => c.isActive),
    budgets: [],
    actuals: actualsOf(rows),
    priorMonths: [],
  })
  expect(month.expense.actual).not.toBe(cashflowTotals(rows).expense)
})

test('the flexible section ids the allowance sums include a hidden flexible category', () => {
  const picked = selectBudgetCategories(groups, categories, usedIds)
  const flexible = [...categorySections(picked.groups, picked.categories)]
    .filter(([, s]) => s === 'FLEXIBLE')
    .map(([id]) => id)
  expect(flexible).toEqual(expect.arrayContaining(['groceries', 'dining-out', 'old-hobby']))
  expect(flexible).not.toContain('old-unused')
})

test('archiving a category keeps its earlier spending in its group line’s carry', () => {
  const g: Group[] = [
    {
      id: 'g',
      name: 'Fun',
      type: 'PERSONAL',
      budgetLevel: 'GROUP',
      sortOrder: 0,
      isActive: true,
    },
  ]
  const carryWith = (archived: boolean) => {
    const all = [
      cat({ id: 'a', type: 'PERSONAL', groupId: 'g', rollover: true, sortOrder: 1 }),
      cat({ id: 'b', type: 'PERSONAL', groupId: 'g', rollover: true, isActive: !archived }),
    ]
    // Nothing in August itself: the archived category is not selected.
    const picked = selectBudgetCategories(g, all, [])
    const month = buildBudgetMonth({
      month: '2026-08',
      groups: picked.groups,
      categories: picked.categories,
      archived: archivedCategories(all, picked.categories),
      budgets: [{ month: '2026-01', groupId: 'g', amount: 500 }],
      actuals: [],
      priorMonths: [
        { month: '2026-03', categoryId: 'b', amount: -1200 },
        { month: '2026-05', categoryId: 'a', amount: -300 },
      ],
    })
    return month.sections.find((s) => s.key === 'FLEXIBLE')!.lines[0]!.rolloverIn
  }
  expect(carryWith(false)).toBe(2000) // 7 × 500 − 1,500
  expect(carryWith(true)).toBe(2000)
})

test('archivedCategories are the hidden, budgetable expenses that were not selected', () => {
  const all = [
    cat({ id: 'on', type: 'PERSONAL', groupId: 'g' }),
    cat({ id: 'off', type: 'PERSONAL', groupId: 'g', isActive: false }),
    cat({ id: 'off-used', type: 'PERSONAL', groupId: 'g', isActive: false }),
    cat({ id: 'off-etf', type: 'INVESTMENT', groupId: 'g', isActive: false }),
    cat({ id: 'off-pay', type: 'INCOME', groupId: 'g', isActive: false }),
    cat({
      id: 'off-out',
      type: 'PERSONAL',
      groupId: 'g',
      isActive: false,
      excludeFromBudget: true,
    }),
  ]
  const selected = selectBudgetCategories([], all, ['off-used']).categories
  expect(archivedCategories(all, selected).map((c) => c.id)).toEqual(['off'])
})
