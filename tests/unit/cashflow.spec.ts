import { test, expect } from '@playwright/test'
import {
  cashflowByMonth,
  cashflowTotals,
  sankey,
  windowSavingsRate,
  type CashflowRow,
} from '../../lib/finance/cashflow'

const row = (
  date: string,
  amount: number,
  categoryId: string | null,
  categoryType: CashflowRow['categoryType'],
  isTransfer = false
): CashflowRow => ({
  date: new Date(`${date}T00:00:00Z`),
  amount,
  categoryId,
  categoryType,
  isTransfer,
})

const groups = [
  { id: 'g-home', name: 'Home' },
  { id: 'g-food', name: 'Food' },
]
const categories = [
  { id: 'salary', name: 'Salary', groupId: null },
  { id: 'rent', name: 'Rent', groupId: 'g-home' },
  { id: 'groceries', name: 'Groceries', groupId: 'g-food' },
  { id: 'cafe', name: 'Cafe', groupId: 'g-food' },
]

const rows = [
  row('2026-03-01', 3000, 'salary', 'INCOME'),
  row('2026-03-02', -1200, 'rent', 'FIXED'),
  row('2026-03-05', -300, 'groceries', 'PERSONAL'),
  row('2026-03-06', -50, 'cafe', 'PERSONAL'),
  row('2026-03-07', -500, null, 'TRANSFER'),
  row('2026-03-08', -400, 'etf', 'INVESTMENT'),
  row('2026-03-09', -999, 'groceries', 'PERSONAL', true),
  row('2026-04-01', 1000, 'salary', 'INCOME'),
  row('2026-04-02', -1200, 'rent', 'FIXED'),
]

test('cash flow by month leaves out transfers and investments', () => {
  expect(cashflowByMonth(rows)).toEqual([
    { month: '2026-03', income: 3000, expense: 1550, net: 1450, savingsRate: (1450 / 3000) * 100 },
    { month: '2026-04', income: 1000, expense: 1200, net: -200, savingsRate: -20 },
  ])
})

test('sankey link values balance at the hub and each group, with a surplus node', () => {
  const g = sankey(
    rows.filter((r) => r.date.getUTCMonth() === 2),
    groups,
    categories
  )
  const hub = g.nodes.findIndex((n) => n.kind === 'hub')
  const into = (i: number) => g.links.filter((l) => l.target === i).reduce((s, l) => s + l.value, 0)
  const outOf = (i: number) =>
    g.links.filter((l) => l.source === i).reduce((s, l) => s + l.value, 0)

  expect(into(hub)).toBe(3000)
  expect(outOf(hub)).toBe(3000)
  g.nodes.forEach((n, i) => {
    if (n.kind === 'group') expect(outOf(i)).toBe(into(i))
  })
  const surplus = g.nodes.findIndex((n) => n.kind === 'surplus')
  expect(into(surplus)).toBe(1450)
  expect(g.nodes.find((n) => n.kind === 'group' && n.id === 'g-food')!.name).toBe('Food')
})

test('a deficit node feeds the hub when spending exceeds income', () => {
  const g = sankey(
    rows.filter((r) => r.date.getUTCMonth() === 3),
    groups,
    categories
  )
  expect(g.nodes.some((n) => n.kind === 'surplus')).toBe(false)
  const deficit = g.nodes.findIndex((n) => n.kind === 'deficit')
  expect(g.links.find((l) => l.source === deficit)!.value).toBe(200)
})

test('empty input gives an empty graph', () => {
  expect(sankey([], groups, categories)).toEqual({ nodes: [], links: [] })
  expect(cashflowByMonth([])).toEqual([])
})

test('window savings rate sums complete months and skips the partial current one', () => {
  const months = [
    { month: '2026-01', income: 4000, expense: 3000, net: 1000, savingsRate: 25 },
    { month: '2026-02', income: 1000, expense: 1500, net: -500, savingsRate: -50 },
    // Partial current month: a tiny income gives an extreme per-month rate.
    { month: '2026-03', income: 2, expense: 400, net: -398, savingsRate: -19900 },
  ]
  // (1000 − 500) / (4000 + 1000) = 10%, not the mean of 25 and −50.
  expect(windowSavingsRate(months, '2026-03')).toBeCloseTo(10)
  expect(windowSavingsRate(months.slice(2), '2026-03')).toBeNull()
})

test('period totals keep a refund that outweighs its own category', () => {
  const period = [
    row('2026-05-01', 1000, 'salary', 'INCOME'),
    row('2026-05-02', -400, 'rent', 'FIXED'),
    // A refund with no charge in the same category: the Sankey drops it.
    row('2026-05-03', 100, 'cafe', 'PERSONAL'),
  ]
  const g = sankey(period, groups, categories)
  expect(g.nodes.some((n) => n.kind === 'category' && n.id === 'cafe')).toBe(false)
  expect(cashflowTotals(period)).toEqual({ income: 1000, expense: 300, net: 700 })
})
