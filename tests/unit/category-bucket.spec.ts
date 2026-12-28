import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { BudgetBucket, CategoryType } from '@prisma/client'
import {
  bucketAllowed,
  bucketChoices,
  bucketOf,
  bucketSummary,
  newCategoryDefaults,
  bucketCollapsed,
} from '../../lib/finance/budget-buckets'

// The Budget bucket control on Settings › Categories, and the Budget page's
// first run.

/** Where a category made on the Categories screen lands on Budget. */
const landsIn = (type: CategoryType, picked: BudgetBucket | null) =>
  bucketOf({
    type,
    variability: null,
    excludeFromBudget: false,
    ...newCategoryDefaults(type, picked),
  })

test('a new category left on Automatic lands where its type says', () => {
  expect(landsIn('FIXED', null)).toBe('FIXED')
  expect(landsIn('PERSONAL', null)).toBe('SPENDING')
  expect(landsIn('INVESTMENT', null)).toBe('BUILD')
  expect(landsIn('INCOME', null)).toBeNull()
  expect(landsIn('TRANSFER', null)).toBeNull()
})

test('a bucket picked by hand wins over the type', () => {
  expect(landsIn('FIXED', 'GOALS')).toBe('GOALS')
  expect(landsIn('PERSONAL', 'BUILD')).toBe('BUILD')
  expect(landsIn('INVESTMENT', 'GOALS')).toBe('GOALS')
  // A fixed category set back to Automatic later is Fixed again.
  expect(newCategoryDefaults('FIXED', 'GOALS')).toEqual({ variability: 'FIXED', bucket: 'GOALS' })
  // Nothing is stored that the type does not need.
  expect(newCategoryDefaults('PERSONAL', null)).toEqual({ bucket: null })
  expect(newCategoryDefaults('INCOME', null)).toEqual({ bucket: null })
})

test('each type is offered only the buckets it may take', () => {
  expect(bucketChoices('FIXED')).toEqual(['FIXED', 'BUILD', 'GOALS', 'SPENDING'])
  expect(bucketChoices('PERSONAL')).toEqual(['FIXED', 'BUILD', 'GOALS', 'SPENDING'])
  expect(bucketChoices('INVESTMENT')).toEqual(['BUILD', 'GOALS'])
  expect(bucketChoices('INCOME')).toEqual([])
  expect(bucketChoices('TRANSFER')).toEqual([])
  for (const type of ['FIXED', 'PERSONAL', 'INVESTMENT', 'INCOME', 'TRANSFER'] as const) {
    for (const b of bucketChoices(type)) expect(bucketAllowed(type, b), `${type} ${b}`).toBe(true)
  }
})

test('a category row says its bucket, and whether it was picked by hand', () => {
  const row = { variability: null, bucket: null, excludeFromBudget: false } as const
  expect(bucketSummary({ ...row, type: 'PERSONAL' })).toBe('Spending, automatic')
  expect(bucketSummary({ ...row, type: 'FIXED', variability: 'FIXED' })).toBe('Fixed, automatic')
  // A fixed-type category made before the bucket control has no variability.
  expect(bucketSummary({ ...row, type: 'FIXED' })).toBe('Spending, automatic')
  expect(bucketSummary({ ...row, type: 'PERSONAL', bucket: 'GOALS' })).toBe('Goals')
  expect(bucketSummary({ ...row, type: 'INVESTMENT', bucket: 'BUILD' })).toBe('Build')
  expect(bucketSummary({ ...row, type: 'INVESTMENT' })).toBe('Not on Budget')
  expect(bucketSummary({ ...row, type: 'PERSONAL', excludeFromBudget: true })).toBe('Not on Budget')
  // Income and transfers are never on Budget, so the row says nothing.
  expect(bucketSummary({ ...row, type: 'INCOME' })).toBeNull()
  expect(bucketSummary({ ...row, type: 'TRANSFER' })).toBeNull()
})

test('the Categories screen saves the bucket through the shared mutations', () => {
  const action = readFileSync('actions/finance/categories.ts', 'utf8')
  expect(action).toContain('newCategoryDefaults(data.type, data.bucket ?? null)')
  expect(action).toMatch(/createCategoryFor\(\s*userId,[\s\S]*?'web'\s*\)/)
  expect(action).toContain("updateCategoryFor(userId, id, data, 'web')")
  const page = readFileSync('app/settings/categories/page.tsx', 'utf8')
  expect(page).toContain('Budget bucket')
  expect(page).toContain('bucketSummary(category)')
})

test('with no budget yet, buckets that have categories start open', () => {
  // Fixed, Build and Goals are remembered as folded until the user opens them.
  const first = { firstRun: true, folded: undefined, saved: true }
  expect(bucketCollapsed({ ...first, lines: 3 })).toBe(false)
  // An empty bucket has no row to type in.
  expect(bucketCollapsed({ ...first, lines: 0 })).toBe(true)
  // Folding or opening one by hand wins for the visit.
  expect(bucketCollapsed({ ...first, folded: true, lines: 3 })).toBe(true)
  expect(bucketCollapsed({ ...first, folded: false, lines: 0 })).toBe(false)
  // With a budget set, the saved state decides, as before.
  const later = { firstRun: false, folded: undefined, lines: 3 }
  expect(bucketCollapsed({ ...later, saved: true })).toBe(true)
  expect(bucketCollapsed({ ...later, saved: false })).toBe(false)
  // Typing the first amount must not fold the bucket being typed in.
  const screen = readFileSync('components/budget/budget-screen.tsx', 'utf8')
  expect(screen).toContain('firstRunMonth === month')
})

test('an empty bucket links to where categories are given one', () => {
  const card = readFileSync('components/budget/budget-bucket-card.tsx', 'utf8')
  expect(card).toContain('href="/settings/categories"')
  expect(card).toContain('Choose categories for {bucket.label}')
  // First run shows the rows the note tells the user to type in.
  expect(card).toContain('useState(firstRun)')
})

test('the Budget summary measures runway against the user’s own threshold', () => {
  const line = readFileSync('components/budget/budget-summary-line.tsx', 'utf8')
  expect(line).toContain('settings?.minRunwayMonths')
  expect(line).not.toContain('RUNWAY_TARGET_MONTHS')
})
