import { test, expect } from '@playwright/test'
import {
  allowanceCategoryIds,
  allowanceTotals,
  buildBuckets,
  fixedCostCategoryIds,
  type BucketCategoryInput,
} from '../../lib/finance/budget-buckets'
import { buildBudgetMonth, type BudgetGroupInput } from '../../lib/finance/budget'

// Made-up figures throughout. The weekly allowance and runway follow the
// Budget screen's buckets, not variability alone.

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
  { id: 'g-food', name: 'Food', type: 'PERSONAL', budgetLevel: 'GROUP', sortOrder: 1 },
  { id: 'g-home', name: 'Home', type: 'FIXED', budgetLevel: 'GROUP', sortOrder: 2 },
]

const categories = [
  cat({ id: 'pay', type: 'INCOME' }),
  cat({ id: 'groceries', type: 'PERSONAL', groupId: 'g-food', variability: 'FLEXIBLE' }),
  cat({ id: 'rent', type: 'FIXED', groupId: 'g-home', variability: 'FIXED' }),
  cat({ id: 'fun', type: 'PERSONAL', variability: 'FLEXIBLE', rollover: true }),
  cat({ id: 'travel-fund', type: 'PERSONAL', bucket: 'GOALS' }),
  cat({ id: 'gym', type: 'PERSONAL', variability: 'FLEXIBLE', bucket: 'FIXED' }),
  cat({ id: 'coffee', type: 'PERSONAL', variability: 'FIXED', bucket: 'SPENDING' }),
  cat({ id: 'gifts', type: 'PERSONAL', variability: 'NON_MONTHLY' }),
  cat({ id: 'etf', type: 'INVESTMENT', bucket: 'BUILD' }),
]

const budgets = [
  { month: '2026-10', categoryId: 'fun', amount: 100 },
  { month: '2026-11', groupId: 'g-food', amount: 400 },
  { month: '2026-11', groupId: 'g-home', amount: 1500 },
  { month: '2026-11', categoryId: 'fun', amount: 100 },
  { month: '2026-11', categoryId: 'travel-fund', amount: 300 },
  { month: '2026-11', categoryId: 'gym', amount: 60 },
  { month: '2026-11', categoryId: 'coffee', amount: 20 },
  { month: '2026-11', categoryId: 'gifts', amount: 80 },
]

const actuals = [
  { categoryId: 'groceries', amount: -150 },
  { categoryId: 'fun', amount: -30 },
  { categoryId: 'travel-fund', amount: -300 },
  { categoryId: 'gym', amount: -60 },
  { categoryId: 'coffee', amount: -5 },
  { categoryId: 'gifts', amount: -10 },
]

function month() {
  const built = buildBudgetMonth({
    month: '2026-11',
    groups,
    categories,
    budgets,
    actuals,
    priorMonths: [{ month: '2026-10', categoryId: 'fun', amount: -60 }],
  })
  const buckets = buildBuckets({
    month: '2026-11',
    sections: built.sections,
    groups,
    categories,
    budgets,
    moved: [],
  })
  return { sections: built.sections, buckets }
}

test('money for a goal is not in the weekly allowance, nor is a Fixed bucket category', () => {
  // Food 400, fun 100 with 40 carried in, coffee 20.
  expect(allowanceTotals(month())).toEqual({ budget: 520, rolloverIn: 40, actual: 185 })
})

test('the rows the allowance sums are the same categories as its budget', () => {
  const ids = allowanceCategoryIds(groups, categories)
  expect([...ids].sort()).toEqual(['coffee', 'fun', 'groceries'])
  const spent = -actuals.filter((a) => ids.includes(a.categoryId)).reduce((s, a) => s + a.amount, 0)
  expect(spent).toBe(allowanceTotals(month()).actual)
})

test('runway counts the Fixed bucket as fixed costs, and money set aside never', () => {
  expect(fixedCostCategoryIds(groups, categories)).toEqual(['rent', 'gym'])
  expect(
    fixedCostCategoryIds(groups, [
      cat({ id: 'goal', type: 'PERSONAL', variability: 'FIXED', bucket: 'GOALS' }),
      // Left off the budget, but still a cost to cover.
      cat({ id: 'off-budget', type: 'FIXED', variability: 'FIXED', excludeFromBudget: true }),
    ])
  ).toEqual(['off-budget'])
})

test('a group budgeted as one line is a fixed cost, or not, as a whole', () => {
  const members = [
    cat({ id: 'rent', type: 'FIXED', groupId: 'g-home', variability: 'FIXED', sortOrder: 1 }),
    cat({ id: 'repairs', type: 'FIXED', groupId: 'g-home', variability: 'FLEXIBLE', sortOrder: 2 }),
    // Inside the line, a member's own bucket is ignored on Budget too.
    cat({
      id: 'furnace-fund',
      type: 'FIXED',
      groupId: 'g-home',
      variability: 'FIXED',
      bucket: 'GOALS',
      sortOrder: 3,
    }),
    // Not in the line: its own bucket decides.
    cat({
      id: 'off-budget',
      type: 'FIXED',
      groupId: 'g-home',
      variability: 'FLEXIBLE',
      excludeFromBudget: true,
      sortOrder: 4,
    }),
    cat({ id: 'groceries', type: 'PERSONAL', groupId: 'g-food', variability: 'FLEXIBLE' }),
    cat({
      id: 'meal-plan',
      type: 'PERSONAL',
      groupId: 'g-food',
      variability: 'FIXED',
      sortOrder: 1,
    }),
  ]
  const ids = fixedCostCategoryIds(groups, members)
  expect(ids).toEqual(['rent', 'repairs', 'furnace-fund'])

  // The same rows as the Budget screen's Fixed bucket.
  const spent = members
    .filter((c) => !c.excludeFromBudget)
    .map((c, i) => ({ categoryId: c.id, amount: -(10 ** i) }))
  const built = buildBudgetMonth({
    month: '2026-11',
    groups,
    categories: members,
    budgets: [],
    actuals: spent,
    priorMonths: [],
  })
  const buckets = buildBuckets({
    month: '2026-11',
    sections: built.sections,
    groups,
    categories: members,
    budgets: [],
    moved: [],
  })
  const fixed = -spent.filter((a) => ids.includes(a.categoryId)).reduce((s, a) => s + a.amount, 0)
  expect(buckets.find((b) => b.key === 'FIXED')!.totals.actual).toBe(fixed)
})
