import { test, expect } from '@playwright/test'
import type { CategoryType } from '@prisma/client'
import { breakdownRows, uncategorisedItems } from '../../lib/finance/breakdown'
import { cashflowSummary, cashflowTotals, type SummaryRow } from '../../lib/finance/cashflow'
import { spendingOfSummary } from '../../lib/finance/spending'

// Made-up figures throughout. The Reports summary, the Dashboard spending card
// and the Cash flow section read one set of rules (sideOf).

const row = (amount: number, categoryType: CategoryType | null, setAside = false): SummaryRow => ({
  date: new Date('2026-11-10T00:00:00Z'),
  amount,
  categoryId: categoryType,
  categoryType,
  setAside,
})

const month = [
  row(5000, 'INCOME'),
  row(-2000, 'FIXED'),
  row(-1000, 'PERSONAL'),
  row(-1000, 'INVESTMENT'),
  row(-200, null),
]

test('the Reports summary equals the Cash flow section: investments out, uncategorised in', () => {
  const s = cashflowSummary(month)
  expect(s).toMatchObject({ income: 5000, expense: 3200, net: 1800 })
  expect({ income: s.income, expense: s.expense, net: s.net }).toEqual(cashflowTotals(month))
})

test('uncategorised money in counts as income, money out as spending', () => {
  const s = cashflowSummary([...month, row(75, null)])
  expect(s).toMatchObject({
    income: 5075,
    expense: 3200,
    uncategorisedIn: 75,
    uncategorisedOut: -200,
  })
})

test('a month of net refunds is negative spending, not positive', () => {
  const s = cashflowSummary([row(-40, 'PERSONAL'), row(100, 'PERSONAL')])
  expect(s.expense).toBe(-60)
  expect(s.net).toBe(60)
})

test('the Dashboard spending card counts an uncategorised purchase, as Reports does', () => {
  const rows = [row(-2100, 'PERSONAL'), row(-900, null)]
  expect(spendingOfSummary(cashflowSummary(rows))).toBe(3000)
  expect(spendingOfSummary(cashflowSummary(rows))).toBe(cashflowTotals(rows).expense)
})

test('money set aside is in the Reports total and out of the spending card', () => {
  const s = cashflowSummary([row(-500, 'PERSONAL'), row(-300, 'PERSONAL', true)])
  expect(s.expense).toBe(800)
  expect(s.setAside).toBe(-300)
  expect(spendingOfSummary(s)).toBe(500)
})

test('the breakdown lists add up to the summary: no investments, uncategorised by sign', () => {
  const s = cashflowSummary([...month, row(75, null)])
  const items = [
    { categoryId: 'pay', categoryName: 'Pay', categoryType: 'INCOME' as const, total: 5000 },
    { categoryId: 'rent', categoryName: 'Rent', categoryType: 'FIXED' as const, total: -2000 },
    { categoryId: 'fun', categoryName: 'Fun', categoryType: 'PERSONAL' as const, total: -1000 },
    { categoryId: 'etf', categoryName: 'ETF', categoryType: 'INVESTMENT' as const, total: -1000 },
    ...uncategorisedItems(s),
  ]
  const sum = (kind: 'income' | 'expense', view: 'category' | 'group') =>
    breakdownRows(items, kind, view).reduce((t, r) => t + r.amount, 0)
  for (const view of ['category', 'group'] as const) {
    expect(sum('expense', view)).toBe(s.expense)
    expect(sum('income', view)).toBe(s.income)
  }
  // Nothing to open: uncategorised is not a category.
  const uncat = breakdownRows(items, 'expense', 'category').find((r) => r.amount === 200)!
  expect(uncat.label).toBe('Uncategorised')
  expect(uncat.categoryId).toBeUndefined()
})
