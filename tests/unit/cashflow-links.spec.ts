import { test, expect } from '@playwright/test'
import { rankedGroups, transactionsHref } from '../../components/reports/cashflow-links'
import { sankey, type CashflowRow } from '../../lib/finance/cashflow'

const row = (amount: number, categoryId: string | null = null): CashflowRow => ({
  date: new Date('2026-05-10T00:00:00Z'),
  amount,
  categoryId,
  categoryType: categoryId ? 'INCOME' : null,
})

test('uncategorised links carry the side they count on', () => {
  expect(transactionsHref(null, '2026-05-01', '2026-05-31', 'income')).toBe(
    '/transactions?uncategorized=true&direction=in&from=2026-05-01&to=2026-05-31'
  )
  expect(transactionsHref(null, '2026-05-01', '2026-05-31', 'expense')).toBe(
    '/transactions?uncategorized=true&direction=out&from=2026-05-01&to=2026-05-31'
  )
  expect(transactionsHref('rent', '2026-05-01', '2026-05-31', 'expense')).toBe(
    '/transactions?category=rent&from=2026-05-01&to=2026-05-31'
  )
})

test('ranked rows mark uncategorised income and spending apart', () => {
  const graph = sankey(
    [row(500, 'salary'), row(80), row(-120)],
    [],
    [{ id: 'salary', name: 'Salary', groupId: null }]
  )
  const rows = rankedGroups(graph).flatMap((g) => g.rows)
  const uncategorised = rows.filter((r) => r.id === null)
  expect(uncategorised.map((r) => [r.value, r.side])).toEqual([
    [80, 'income'],
    [120, 'expense'],
  ])
})
