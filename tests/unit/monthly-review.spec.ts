import { test, expect } from '@playwright/test'
import {
  budgetAvailable,
  reviewFigures,
  type CategoryTotal,
} from '../../lib/finance/monthly-review'
import { buildBudgetMonth } from '../../lib/finance/budget'

const t = (categoryId: string, type: CategoryTotal['type'], amount: number): CategoryTotal => ({
  categoryId,
  name: categoryId,
  type,
  amount,
})

const thisMonth = [
  t('salary', 'INCOME', 3000),
  t('rent', 'FIXED', -1200),
  t('groceries', 'PERSONAL', -400),
  t('cafe', 'PERSONAL', -90),
  t('books', 'PERSONAL', -60),
  t('games', 'PERSONAL', -40),
  t('gym', 'FIXED', -30),
  t('move', 'TRANSFER', -500),
]
const lastMonth = [
  t('salary', 'INCOME', 2800),
  t('rent', 'FIXED', -1200),
  t('groceries', 'PERSONAL', -300),
  t('travel', 'PERSONAL', -250),
]

const budgetMonth = buildBudgetMonth({
  month: '2026-03',
  groups: [],
  categories: ['rent', 'groceries'].map((id, i) => ({
    id,
    name: id,
    type: i ? ('PERSONAL' as const) : ('FIXED' as const),
    groupId: null,
    variability: i ? ('FLEXIBLE' as const) : ('FIXED' as const),
    rollover: false,
    excludeFromBudget: false,
    sortOrder: i,
  })),
  budgets: [
    { month: '2026-03', categoryId: 'rent', amount: 1200 },
    { month: '2026-03', categoryId: 'groceries', amount: 350 },
  ],
  actuals: [
    { categoryId: 'rent', amount: -1200 },
    { categoryId: 'groceries', amount: -400 },
  ],
  priorMonths: [],
})

const figures = reviewFigures({
  month: '2026-03',
  thisMonth,
  lastMonth,
  budgetMonth,
  netWorthStart: 10000,
  netWorthEnd: 11500,
  goals: [
    { id: 'g1', title: 'Fund', current: 2500, target: 10000 },
    { id: 'g2', title: 'Revenue', current: null, target: 5000 },
  ],
})

test('totals compare with last month and ignore transfers', () => {
  expect(figures.totals.thisMonth).toEqual({ income: 3000, expense: 1820, net: 1180 })
  expect(figures.totals.lastMonth).toEqual({ income: 2800, expense: 1750, net: 1050 })
  expect(figures.totals.change).toEqual({ income: 200, expense: 70, net: 130 })
})

test('top five categories by spend', () => {
  expect(figures.topCategories.map((c) => c.categoryId)).toEqual([
    'rent',
    'groceries',
    'cafe',
    'books',
    'games',
  ])
})

test('top five changes by size, including categories that dropped to zero', () => {
  expect(figures.topChanges.map((c) => [c.categoryId, c.change])).toEqual([
    ['travel', -250],
    ['groceries', 100],
    ['cafe', 90],
    ['books', 60],
    ['games', 40],
  ])
})

test('budget hits and misses, net worth change and goal progress', () => {
  expect(figures.budget!.hits.map((l) => l.key)).toEqual(['cat:rent'])
  expect(figures.budget!.misses.map((l) => [l.key, l.remaining])).toEqual([['cat:groceries', -50]])
  expect(figures.netWorth).toEqual({ start: 10000, end: 11500, change: 1500 })
  expect(figures.goals.map((g) => g.pct)).toEqual([25, null])
  expect(JSON.parse(JSON.stringify(figures))).toEqual(figures)
})

test('uncategorised rows count by sign in the totals but not in top categories', () => {
  const figures = reviewFigures({
    month: '2026-03',
    thisMonth: [
      t('salary', 'INCOME', 3000),
      t('rent', 'FIXED', -1200),
      t('uncategorised-in', null, 50),
      t('uncategorised-out', null, -600),
    ],
    lastMonth: [],
    budgetMonth: null,
    netWorthStart: null,
    netWorthEnd: null,
    goals: [],
  })
  expect(figures.totals.thisMonth).toEqual({ income: 3050, expense: 1800, net: 1250 })
  expect(figures.topCategories.map((c) => c.categoryId)).toEqual(['rent'])
  expect(figures.topChanges.map((c) => c.categoryId)).toEqual(['rent'])
})

test('saving figures carry saved, invested and the savings rate from the totals', () => {
  const withSaving = reviewFigures({
    month: '2026-03',
    thisMonth,
    lastMonth,
    budgetMonth: null,
    netWorthStart: null,
    netWorthEnd: null,
    goals: [],
    saving: {
      thisMonth: { saved: 500, invested: -200 },
      lastMonth: { saved: 300, invested: 400 },
    },
  })
  const s = withSaving.saving!
  expect(s.thisMonth.saved).toBe(500)
  expect(s.thisMonth.invested).toBe(-200)
  // (3000 − 1820) ÷ 3000 and (2800 − 1750) ÷ 2800
  expect(s.thisMonth.savingsRate).toBeCloseTo(39.33, 1)
  expect(s.lastMonth.savingsRate).toBeCloseTo(37.5, 1)
  expect(s.change.saved).toBe(200)
  expect(s.change.invested).toBe(-600)
  expect(s.change.savingsRate).toBeCloseTo(1.83, 1)
  // Reviews without saving input carry none.
  expect(figures.saving).toBeUndefined()
})

test('budget rollover carries into the review, including carry-only lines', () => {
  const category = (id: string, sortOrder: number) => ({
    id,
    name: id,
    type: 'PERSONAL' as const,
    groupId: null,
    variability: 'FLEXIBLE' as const,
    rollover: true,
    excludeFromBudget: false,
    sortOrder,
  })
  const rolled = buildBudgetMonth({
    month: '2026-03',
    groups: [],
    categories: [category('dining', 0), category('gifts', 1)],
    budgets: [
      { month: '2026-02', categoryId: 'dining', amount: 300 },
      { month: '2026-03', categoryId: 'dining', amount: 200 },
      // Gifts is set to zero in March, so it has only what February left.
      { month: '2026-02', categoryId: 'gifts', amount: 80 },
      { month: '2026-03', categoryId: 'gifts', amount: 0 },
    ],
    actuals: [{ categoryId: 'dining', amount: -250 }],
    priorMonths: [
      { month: '2026-02', categoryId: 'dining', amount: -200 },
      { month: '2026-02', categoryId: 'gifts', amount: -30 },
    ],
  })
  const review = reviewFigures({
    month: '2026-03',
    thisMonth: [],
    lastMonth: [],
    budgetMonth: rolled,
    netWorthStart: null,
    netWorthEnd: null,
    goals: [],
  })
  const dining = review.budget!.hits.find((l) => l.key === 'cat:dining')!
  expect(dining).toMatchObject({ budget: 200, rolloverIn: 100, actual: 250, remaining: 50 })
  // "$250 of $300", within budget, as Budget shows it.
  expect(budgetAvailable(dining)).toBe(300)
  const gifts = review.budget!.hits.find((l) => l.key === 'cat:gifts')!
  expect(gifts).toMatchObject({ budget: 0, rolloverIn: 50, remaining: 50 })
})

test('a review saved before rollover was kept reads its amount from remaining', () => {
  expect(budgetAvailable({ budget: 200, actual: 250, remaining: 50 })).toBe(300)
})

test('spending against a stored $0 budget is a miss', () => {
  const zeroed = buildBudgetMonth({
    month: '2026-03',
    groups: [],
    categories: [
      {
        id: 'games',
        name: 'games',
        type: 'PERSONAL' as const,
        groupId: null,
        variability: 'FLEXIBLE' as const,
        rollover: false,
        excludeFromBudget: false,
        sortOrder: 0,
      },
    ],
    budgets: [{ month: '2026-03', categoryId: 'games', amount: 0 }],
    actuals: [{ categoryId: 'games', amount: -40 }],
    priorMonths: [],
  })
  const review = reviewFigures({
    month: '2026-03',
    thisMonth: [],
    lastMonth: [],
    budgetMonth: zeroed,
    netWorthStart: null,
    netWorthEnd: null,
    goals: [],
  })
  expect(review.budget!.misses).toEqual([
    expect.objectContaining({ key: 'cat:games', budget: 0, actual: 40, remaining: -40 }),
  ])
  expect(review.budget!.hits).toEqual([])
})
