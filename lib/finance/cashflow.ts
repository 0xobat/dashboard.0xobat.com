import type { CategoryType } from '@prisma/client'

/**
 * Cash flow by month and the Sankey graph. Pure, pinned by
 * tests/unit/cashflow.spec.ts.
 *
 * Transfers never count. INVESTMENT rows count as saved, not spent, so they
 * are left out as well. Uncategorised rows count by sign: money in as income,
 * money out as expense.
 */

export interface CashflowRow {
  date: Date
  /** Signed: money out negative. */
  amount: number
  categoryId: string | null
  categoryType: CategoryType | null
  isTransfer?: boolean
}

export interface CashflowMonth {
  month: string
  income: number
  /** Spent, positive. */
  expense: number
  net: number
  /** Percent of income kept. Null when income is zero or less. */
  savingsRate: number | null
}

export interface SankeyGroupInput {
  id: string
  name: string
}

export interface SankeyCategoryInput {
  id: string
  name: string
  groupId: string | null
}

export type SankeyNodeKind = 'income' | 'hub' | 'group' | 'category' | 'surplus' | 'deficit'

export interface SankeyNode {
  name: string
  kind: SankeyNodeKind
  /** Category id for income and category nodes; group id for group nodes. Null otherwise. */
  id: string | null
}

/** recharts Sankey shape: source and target are node indexes. */
export interface SankeyLink {
  source: number
  target: number
  value: number
}

export interface SankeyGraph {
  nodes: SankeyNode[]
  links: SankeyLink[]
}

const round2 = (n: number) => Math.round(n * 100) / 100
const monthOf = (d: Date) => d.toISOString().slice(0, 7)

export const UNCATEGORISED = 'uncategorised'
const UNGROUPED = 'ungrouped'

export type Side = 'income' | 'expense' | null

/** Which side of the cash flow a row counts on, or null for transfers and investments. */
export function sideOf(r: Pick<CashflowRow, 'amount' | 'categoryType' | 'isTransfer'>): Side {
  if (r.isTransfer || r.categoryType === 'TRANSFER' || r.categoryType === 'INVESTMENT') return null
  if (r.categoryType === 'INCOME') return 'income'
  if (r.categoryType === 'FIXED' || r.categoryType === 'PERSONAL') return 'expense'
  // Uncategorised
  return r.amount > 0 ? 'income' : 'expense'
}

/**
 * The one savings-rate definition: (income − spending) ÷ income as a percent,
 * null when income is zero or less. Over several months, pass the totals:
 * the rate is summed then divided, never an average of monthly rates.
 * Used by Reports, the dashboard, the monthly review and lib/finance/saving.ts.
 */
export function savingsRateOf(income: number, spending: number): number | null {
  return income > 0 ? ((income - spending) / income) * 100 : null
}

export function cashflowByMonth(rows: CashflowRow[]): CashflowMonth[] {
  const sums = new Map<string, { income: number; expense: number }>()
  for (const r of rows) {
    const side = sideOf(r)
    if (!side) continue
    const k = monthOf(r.date)
    const s = sums.get(k) ?? { income: 0, expense: 0 }
    if (side === 'income') s.income += r.amount
    else s.expense -= r.amount
    sums.set(k, s)
  }
  return [...sums.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, s]) => {
      const income = round2(s.income)
      const expense = round2(s.expense)
      const net = round2(income - expense)
      return { month, income, expense, net, savingsRate: savingsRateOf(income, expense) }
    })
}

export interface CashflowTotals {
  income: number
  /** Spent, positive. */
  expense: number
  net: number
}

/**
 * Signed income and spending over a set of rows, the same sums as
 * cashflowByMonth. A refund lowers spending even when it outweighs its own
 * category's charges, which the Sankey cannot draw.
 */
export function cashflowTotals(rows: CashflowRow[]): CashflowTotals {
  let income = 0
  let expense = 0
  for (const r of rows) {
    const side = sideOf(r)
    if (side === 'income') income += r.amount
    else if (side === 'expense') expense -= r.amount
  }
  const i = round2(income)
  const e = round2(expense)
  return { income: i, expense: e, net: round2(i - e) }
}

/** A row with whether it funds a Build or Goals line (money set aside). */
export interface SummaryRow extends CashflowRow {
  setAside?: boolean
}

/**
 * One month's cashflowTotals with its parts by category type. The parts are
 * signed (money out negative); `expense` is fixed + personal + uncategorised
 * money out, spent positive. Investments are listed but are not spending.
 */
export interface CashflowSummaryFigures extends CashflowTotals {
  fixed: number
  personal: number
  investment: number
  /** Uncategorised money in (inside `income`) and out (inside `expense`). */
  uncategorisedIn: number
  uncategorisedOut: number
  /** The part of `expense` set aside in Build or Goals lines. */
  setAside: number
}

export function cashflowSummary(rows: SummaryRow[]): CashflowSummaryFigures {
  const s = {
    fixed: 0,
    personal: 0,
    investment: 0,
    uncategorisedIn: 0,
    uncategorisedOut: 0,
    setAside: 0,
  }
  for (const r of rows) {
    if (r.categoryType === 'INVESTMENT' && !r.isTransfer) s.investment += r.amount
    const side = sideOf(r)
    if (!side) continue
    if (r.categoryType === 'FIXED') s.fixed += r.amount
    else if (r.categoryType === 'PERSONAL') s.personal += r.amount
    else if (r.categoryType === null) {
      if (side === 'income') s.uncategorisedIn += r.amount
      else s.uncategorisedOut += r.amount
    }
    if (side === 'expense' && r.setAside) s.setAside += r.amount
  }
  return { ...cashflowTotals(rows), ...s }
}

/**
 * Savings rate over complete months, summed not averaged: total net over total
 * income, so a thin month (the current partial one, or one with partial
 * import coverage) cannot swamp the result. Same rule as getSavingsRate in
 * lib/finance/queries.ts. `currentMonth` (YYYY-MM) and later are left out.
 * Null when the window has no income.
 */
export function windowSavingsRate(months: CashflowMonth[], currentMonth: string): number | null {
  let income = 0
  let expense = 0
  for (const m of months) {
    if (m.month >= currentMonth) continue
    income += m.income
    expense += m.expense
  }
  return savingsRateOf(income, expense)
}

/**
 * Income categories → "Income" hub → expense groups → expense categories.
 * A "Saved" node takes the surplus when income exceeds expense; a "From
 * savings" node feeds the hub when expense exceeds income, so every node
 * balances. Categories whose net is zero or the wrong way round are left out.
 */
export function sankey(
  rows: CashflowRow[],
  groups: SankeyGroupInput[],
  categories: SankeyCategoryInput[]
): SankeyGraph {
  const catById = new Map(categories.map((c) => [c.id, c]))
  const groupById = new Map(groups.map((g) => [g.id, g]))

  const income = new Map<string, number>()
  const expense = new Map<string, number>()
  for (const r of rows) {
    const side = sideOf(r)
    if (!side) continue
    const id = r.categoryId ?? UNCATEGORISED
    if (side === 'income') income.set(id, (income.get(id) ?? 0) + r.amount)
    else expense.set(id, (expense.get(id) ?? 0) - r.amount)
  }

  const incomeCats = [...income.entries()]
    .map(([id, v]) => [id, round2(v)] as const)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
  const expenseCats = [...expense.entries()]
    .map(([id, v]) => [id, round2(v)] as const)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])

  if (incomeCats.length === 0 && expenseCats.length === 0) return { nodes: [], links: [] }

  const nodes: SankeyNode[] = []
  const links: SankeyLink[] = []
  const add = (n: SankeyNode) => nodes.push(n) - 1
  const catName = (id: string) =>
    id === UNCATEGORISED ? 'Uncategorised' : (catById.get(id)?.name ?? 'Unknown')

  const totalIncome = round2(incomeCats.reduce((s, [, v]) => s + v, 0))
  const totalExpense = round2(expenseCats.reduce((s, [, v]) => s + v, 0))

  const hub = add({ name: 'Income', kind: 'hub', id: null })
  for (const [id, v] of incomeCats) {
    links.push({
      source: add({ name: catName(id), kind: 'income', id: id === UNCATEGORISED ? null : id }),
      target: hub,
      value: v,
    })
  }
  if (totalExpense > totalIncome) {
    links.push({
      source: add({ name: 'From savings', kind: 'deficit', id: null }),
      target: hub,
      value: round2(totalExpense - totalIncome),
    })
  }

  // Expense groups in order of size.
  const byGroup = new Map<string, Array<readonly [string, number]>>()
  for (const entry of expenseCats) {
    const [id] = entry
    const gid = id === UNCATEGORISED ? UNCATEGORISED : (catById.get(id)?.groupId ?? UNGROUPED)
    const g = groupById.has(gid) || gid === UNCATEGORISED ? gid : UNGROUPED
    byGroup.set(g, [...(byGroup.get(g) ?? []), entry])
  }
  const groupName = (gid: string) =>
    gid === UNCATEGORISED ? 'Uncategorised' : gid === UNGROUPED ? 'Other' : groupById.get(gid)!.name
  const ordered = [...byGroup.entries()]
    .map(([gid, cats]) => ({ gid, cats, total: round2(cats.reduce((s, [, v]) => s + v, 0)) }))
    .sort((a, b) => b.total - a.total)

  for (const { gid, cats, total } of ordered) {
    const real = gid !== UNCATEGORISED && gid !== UNGROUPED
    const g = add({ name: groupName(gid), kind: 'group', id: real ? gid : null })
    links.push({ source: hub, target: g, value: total })
    for (const [id, v] of cats) {
      links.push({
        source: g,
        target: add({ name: catName(id), kind: 'category', id: id === UNCATEGORISED ? null : id }),
        value: v,
      })
    }
  }

  if (totalIncome > totalExpense) {
    links.push({
      source: hub,
      target: add({ name: 'Saved', kind: 'surplus', id: null }),
      value: round2(totalIncome - totalExpense),
    })
  }

  return { nodes, links }
}
