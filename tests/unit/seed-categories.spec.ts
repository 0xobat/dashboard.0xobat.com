import { test, expect } from '@playwright/test'
import {
  LEGACY_CATEGORY_TARGETS,
  SEED_GROUPS,
  seedCategoryType,
  seedGroupType,
} from '../../lib/finance/seed-categories'
import { normaliseName } from '../../lib/import/normalise'

const all = SEED_GROUPS.flatMap((g) => g.categories.map((c) => ({ group: g, category: c })))

test('15 groups with 57 categories, plus Investments', () => {
  expect(SEED_GROUPS).toHaveLength(16)
  expect(all).toHaveLength(58)
  const investments = SEED_GROUPS.find((g) => g.name === 'Investments')!
  expect(investments.categories.map((c) => c.name)).toEqual(['Investments'])
  expect(seedGroupType(investments)).toBe('INVESTMENT')
})

test('names are clean and unique once normalised', () => {
  const keys = all.map(({ category }) => normaliseName(category.name))
  expect(new Set(keys).size).toBe(keys.length)
  for (const { category } of all)
    expect(category.name).toBe(category.name.replace(/\s+/g, ' ').trim())
  const groupKeys = SEED_GROUPS.map((g) => normaliseName(g.name))
  expect(new Set(groupKeys).size).toBe(groupKeys.length)
})

test('group kind and variability set a seed category type', () => {
  expect(seedCategoryType('income', null)).toBe('INCOME')
  expect(seedCategoryType('transfer', null)).toBe('TRANSFER')
  expect(seedCategoryType('investment', null)).toBe('INVESTMENT')
  expect(seedCategoryType('expense', 'FIXED')).toBe('FIXED')
  expect(seedCategoryType('expense', 'FLEXIBLE')).toBe('PERSONAL')
  expect(seedCategoryType('expense', 'NON_MONTHLY')).toBe('PERSONAL')
})

test('group budgeting, rollover and transfer categories', () => {
  const grouped = SEED_GROUPS.filter((g) => g.budgetLevel === 'GROUP').map((g) => g.name)
  expect(grouped.sort()).toEqual(['Business'])
  const rollover = all
    .filter(({ category }) => category.rollover)
    .map(({ category }) => category.name)
  expect(rollover).toEqual(['Clothing'])
  const transfers = SEED_GROUPS.find((g) => g.name === 'Transfers')!.categories.map((c) => c.name)
  expect(transfers).toEqual(expect.arrayContaining(['Transfer', 'Credit Card Payment']))
})

test('normalising matches messy source spellings', () => {
  expect(normaliseName('Rent, Groceries  & Utilities ')).toBe('rent groceries utilities')
  expect(normaliseName('Housing & Groceries ')).toBe(normaliseName('Housing & Groceries'))
})

test('legacy targets all point at seed categories', () => {
  const names = new Set(all.map(({ category }) => category.name))
  for (const target of Object.values(LEGACY_CATEGORY_TARGETS)) expect(names.has(target)).toBe(true)
})
