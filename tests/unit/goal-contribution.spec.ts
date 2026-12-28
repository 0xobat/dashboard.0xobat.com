import { test, expect } from '@playwright/test'
import { buildBudgetMonth } from '../../lib/finance/budget'
import { buildBuckets, type BucketCategoryInput } from '../../lib/finance/budget-buckets'
import {
  contributionFrom,
  goalsByCategory,
  linkableLines,
} from '../../lib/finance/goal-contribution'
import { GoalCreateBody, GoalPatchBody } from '../../lib/finance/api-schemas'
import type { GoalView } from '../../lib/finance/goal-progress'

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

const groups = [
  {
    id: 'g-home',
    name: 'Home',
    type: 'PERSONAL' as const,
    budgetLevel: 'GROUP' as const,
    sortOrder: 1,
  },
]
const categories = [
  cat({ id: 'pay', type: 'INCOME' }),
  cat({ id: 'rent', type: 'FIXED', groupId: 'g-home', variability: 'FIXED' }),
  cat({ id: 'runway', type: 'INVESTMENT', bucket: 'BUILD' }),
  cat({ id: 'business', type: 'INVESTMENT', bucket: 'BUILD' }),
  cat({ id: 'other-savings', type: 'INVESTMENT' }),
]
const month = '2026-02'
const budgets = [{ month: '2026-01', categoryId: 'runway', amount: 500 }]
const { sections } = buildBudgetMonth({
  month,
  groups,
  categories,
  budgets,
  actuals: [{ categoryId: 'pay', amount: 4000 }],
  priorMonths: [],
})
const budget = {
  month,
  sections,
  buckets: buildBuckets({
    month,
    sections,
    groups,
    categories,
    budgets,
    moved: [
      { categoryId: 'runway', amount: -300 },
      { categoryId: 'business', amount: -50 },
    ],
  }),
}

test('a goal shows its line’s target and what has moved this month', () => {
  expect(contributionFrom(budget, { id: 'runway', name: 'Runway' })).toEqual({
    categoryId: 'runway',
    categoryName: 'Runway',
    month,
    planned: 500,
    actual: 300,
  })
})

test('no target is null, not zero; a category off the Budget screen has no figures', () => {
  expect(contributionFrom(budget, { id: 'business', name: 'Business' })).toMatchObject({
    planned: null,
    actual: 50,
  })
  expect(contributionFrom(budget, { id: 'other-savings', name: 'Other' })).toMatchObject({
    planned: null,
    actual: null,
  })
})

test('the picker offers budget lines and income, never a whole group', () => {
  expect(linkableLines(budget).map((g) => [g.key, g.lines.map((l) => l.id)])).toEqual([
    ['BUILD', ['business', 'runway']],
    ['INCOME', ['pay']],
  ])
})

test('several goals can share a line; unlinked goals are left out', () => {
  const goal = (id: string, categoryId: string | null) =>
    ({
      id,
      contribution: categoryId && contributionFrom(budget, { id: categoryId, name: categoryId }),
    }) as GoalView
  const map = goalsByCategory([goal('a', 'runway'), goal('b', null), goal('c', 'runway')])
  expect([...map].map(([k, v]) => [k, v.map((g) => g.id)])).toEqual([['runway', ['a', 'c']]])
})

test('the API links, clears or leaves out a goal’s category', () => {
  expect(GoalPatchBody.safeParse({ categoryId: 'c1' }).success).toBe(true)
  expect(GoalPatchBody.safeParse({ categoryId: null }).success).toBe(true)
  expect(GoalCreateBody.safeParse({ title: 'Ring', kind: 'SAVINGS' }).success).toBe(true)
  expect(GoalPatchBody.safeParse({ categoryId: 5 }).success).toBe(false)
})
