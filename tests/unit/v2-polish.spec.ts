import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { SUBTYPE_OPTIONS, subtypeLabel } from '../../lib/finance/account-types'
import { uncategorizedSpendWhere } from '../../lib/finance/budget-month'
import { SEED_GROUPS } from '../../lib/finance/seed-categories'

const gte = new Date('2026-03-01T05:00:00Z')
const lt = new Date('2026-04-01T04:00:00Z')

test('uncategorised spending is money out with no category that a budget would count', () => {
  const where = uncategorizedSpendWhere('u1', gte, lt)
  expect(where).toMatchObject({
    userId: 'u1',
    categoryId: null,
    amount: { lt: 0 },
    isExcluded: false,
    isTransfer: false,
    date: { gte, lt },
  })
})

test('the Budget page says how many transactions are uncategorised and links to them', () => {
  const src = readFileSync('components/budget/budget-screen.tsx', 'utf8')
  expect(src).toContain('data.uncategorized.count > 0')
  expect(src).toContain('formatCurrencyPrecise(loose.total)')
  expect(src).toContain('/transactions?month=${month}&uncategorized=true&direction=out')
})

test('every account kind on offer has a plain label; unknown ones show as stored', () => {
  for (const s of Object.values(SUBTYPE_OPTIONS).flat()) {
    expect(subtypeLabel(s), s).not.toBe(s)
  }
  expect(subtypeLabel('checking')).toBe('Chequing')
  expect(subtypeLabel('something else')).toBe('something else')
})

test('the new-account dialog takes any bank name and says where the balance goes', () => {
  const src = readFileSync('app/settings/accounts/page.tsx', 'utf8')
  expect(src).toContain('list={`${prefix}-institutions`}')
  expect(src).toContain('Bank or provider (optional)')
  expect(src).toContain('under Month-end balances')
  expect(src).not.toContain('— none —')
})

test('mapping the last unmapped file stages it without asking for the file again', () => {
  const src = readFileSync('app/settings/import/page.tsx', 'utf8')
  expect(src).toContain('unmapped.every((x) => saved[unmappedId(x)])')
  expect(src).toContain('if (allMapped && !moving && heldFiles.length > 0)')
  expect(src).toContain('Nothing staged yet: choose an account below')
})

test('the starting categories cover a mortgage, a car, pets, children and student loans', () => {
  const names = SEED_GROUPS.flatMap((g) => g.categories.map((c) => c.name))
  for (const n of [
    'Mortgage',
    'Home Improvement',
    'Auto Payment',
    'Auto Maintenance',
    'Pets',
    'Child Care',
    'Child Activities',
    'Student Loans',
  ]) {
    expect(names, n).toContain(n)
  }
  expect(SEED_GROUPS.map((g) => g.name)).toContain('Business')
})
