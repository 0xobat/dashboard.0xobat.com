import { test, expect } from '@playwright/test'
import type { CategoryType } from '@prisma/client'
import {
  PFC_CATEGORY_TARGETS,
  activeCategoryById,
  activeCategoryByName,
  buildCategoryReference,
  categorizationHints,
  pfcFallbackCategoryId,
  usableRules,
  type ResolvableCategory,
} from '../../lib/finance/category-resolve'
import { SEED_GROUPS, seedCategoryType } from '../../lib/finance/seed-categories'
import { firstMatchingRule, type MatchableRule } from '../../lib/import/rules'
import { Prisma } from '@prisma/client'

const cat = (
  id: string,
  name: string,
  type: CategoryType,
  isActive = true
): ResolvableCategory => ({ id, name, type, isActive })

/** The current seed set, all active, plus the retired originals left hidden. */
const seeded: ResolvableCategory[] = SEED_GROUPS.flatMap((g) =>
  g.categories.map((c) => cat(`seed:${c.name}`, c.name, seedCategoryType(g.kind, c.variability)))
)
const retired: ResolvableCategory[] = [
  cat('old:dining', 'Dining Out', 'PERSONAL', false),
  cat('old:transport', 'Transportation', 'FIXED', false),
  cat('old:entertainment', 'Entertainment', 'PERSONAL', false),
  cat('old:personal-care', 'Personal Care', 'PERSONAL', false),
  cat('old:travel', 'Travel', 'PERSONAL', false),
  cat('old:salary', 'Salary/Job', 'INCOME', false),
  cat('old:health', 'Health', 'FIXED', false),
  cat('old:invest', 'Investment and Savings', 'INVESTMENT', false),
]
const categories = [...retired, ...seeded]
const seedNames = new Set(seeded.map((c) => c.name))

test('the Plaid fallback for FOOD_AND_DRINK resolves to the active Restaurants & Bars', () => {
  expect(pfcFallbackCategoryId(categories, 'FOOD_AND_DRINK')).toBe('seed:Restaurants & Bars')
  expect(pfcFallbackCategoryId(categories, 'TRANSPORTATION')).toBe('seed:Taxi & Ride Shares')
  expect(pfcFallbackCategoryId(categories, 'ENTERTAINMENT')).toBe('seed:Entertainment & Recreation')
  expect(pfcFallbackCategoryId(categories, 'PERSONAL_CARE')).toBe('seed:Personal')
  expect(pfcFallbackCategoryId(categories, 'TRAVEL')).toBe('seed:Travel & Vacation')
  expect(pfcFallbackCategoryId(categories, 'INCOME')).toBe('seed:Paychecks')
  expect(pfcFallbackCategoryId(categories, 'TRANSFER_OUT')).toBe('seed:Transfer')
})

test('every Plaid fallback target is a current seed category', () => {
  for (const [pfc, name] of Object.entries(PFC_CATEGORY_TARGETS)) {
    if (name === null) continue
    expect(seedNames.has(name), `${pfc} → ${name}`).toBe(true)
  }
})

test('a Plaid key with no clear target, or an unknown one, resolves to nothing', () => {
  expect(pfcFallbackCategoryId(categories, 'LOAN_PAYMENTS')).toBeNull()
  expect(pfcFallbackCategoryId(categories, 'NOT_A_PFC')).toBeNull()
  expect(pfcFallbackCategoryId(categories, undefined)).toBeNull()
})

test('the Plaid fallback never lands on a hidden category', () => {
  const hiddenTarget = categories.map((c) =>
    c.name === 'Restaurants & Bars' ? { ...c, isActive: false } : c
  )
  expect(pfcFallbackCategoryId(hiddenTarget, 'FOOD_AND_DRINK')).toBeNull()
})

test('a name that only matches a hidden category resolves to null', () => {
  expect(activeCategoryByName(categories, 'Dining Out')).toBeNull()
  expect(activeCategoryByName(categories, 'dining out', 'PERSONAL')).toBeNull()
  expect(activeCategoryByName(categories, 'Salary/Job')).toBeNull()
})

test('a name resolves to the active category, preferring the same type', () => {
  const both = [
    cat('r-in', 'Reimbursements', 'INCOME'),
    cat('r-out', 'Reimbursements', 'PERSONAL'),
    cat('r-old', 'Reimbursements', 'FIXED', false),
  ]
  expect(activeCategoryByName(both, 'reimbursements', 'PERSONAL')).toBe('r-out')
  expect(activeCategoryByName(both, 'Reimbursements', 'INCOME')).toBe('r-in')
  // Type mismatch falls back to the name among active categories only.
  expect(activeCategoryByName(both, 'Reimbursements', 'FIXED')).toBe('r-in')
  expect(activeCategoryByName(categories, ' restaurants  & bars ')).toBe('seed:Restaurants & Bars')
  expect(activeCategoryByName(categories, '')).toBeNull()
})

test('an id resolves only while its category is active', () => {
  expect(activeCategoryById(categories, 'seed:Groceries')).toBe('seed:Groceries')
  expect(activeCategoryById(categories, 'old:dining')).toBeNull()
  expect(activeCategoryById(categories, 'missing')).toBeNull()
  expect(activeCategoryById(categories, '')).toBeNull()
  expect(activeCategoryById(categories, null)).toBeNull()
})

const rule = (
  id: string,
  pattern: string,
  categoryId: string,
  priority: number
): MatchableRule => ({
  id,
  pattern,
  field: 'MERCHANT',
  matchType: 'CONTAINS',
  amountOp: null,
  amountValue: null,
  accountId: null,
  categoryId,
  priority,
})

test('a rule pointing at a hidden category does not assign it', () => {
  const rules = [
    rule('hidden', 'pizza', 'old:dining', 500),
    rule('active', 'pizza', 'seed:Restaurants & Bars', 100),
  ]
  const usable = usableRules(rules, categories)
  expect(usable.map((r) => r.id)).toEqual(['active'])

  const row = {
    accountId: 'a1',
    amount: new Prisma.Decimal('-20'),
    description: 'Pizza Pizza',
    originalDescription: 'PIZZA PIZZA #12',
  }
  expect(firstMatchingRule(usable, row)?.categoryId).toBe('seed:Restaurants & Bars')
  // With only the hidden rule, nothing assigns and the row stays for review.
  expect(firstMatchingRule(usableRules([rules[0]!], categories), row)).toBeNull()
})

test('the AI prompt names only active categories, with no retired names', () => {
  const reference = buildCategoryReference(categories)
  const hints = categorizationHints(categories)
  const listed = [...reference.matchAll(/^- (.+)$/gm)].map((m) => m[1]!)
  const targets = [...hints.matchAll(/→ (.+?) \((?:[A-Z]+)\)/g)].map((m) => m[1]!)
  const activeNames = new Set(categories.filter((c) => c.isActive).map((c) => c.name))
  expect(listed.length).toBeGreaterThan(0)
  expect(targets.length).toBeGreaterThan(0)
  for (const name of [...listed, ...targets]) expect(activeNames.has(name), name).toBe(true)
  for (const old of retired) {
    expect(listed).not.toContain(old.name)
    expect(targets).not.toContain(old.name)
  }
  expect(targets).toContain('Restaurants & Bars')
  expect(targets).toContain('Coffee Shops')
  expect(reference).toContain('### TRANSFER')
  // A hint whose target is hidden or missing is left out.
  const noCoffee = categories.filter((c) => c.name !== 'Coffee Shops')
  expect(categorizationHints(noCoffee)).not.toContain('Coffee Shops')
})
