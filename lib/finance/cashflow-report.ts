import { readTimeZone } from '@/lib/finance/user-settings'
import { prisma } from '@/lib/prisma'
import { isCalendarDay } from '@/lib/finance/calendar-day'
import { countedInReports, loadBaseAmount } from '@/lib/finance/queries'
import { addMonths } from '@/lib/finance/budget'
import { monthInZone } from '@/lib/finance/snapshot-months'
import { transferCategories } from '@/lib/finance/budget-buckets'
import { getExchangeRates } from '@/lib/finance/fx-rates'
import { toSavingRows } from '@/lib/finance/saving'
import {
  cashflowByMonth,
  cashflowSummary,
  cashflowTotals,
  sankey,
  type CashflowMonth,
  type CashflowRow,
  type CashflowTotals,
  type SankeyGraph,
} from '@/lib/finance/cashflow'
import {
  spendingByMerchant,
  spendingFromGraph,
  type SpendingBy,
  type SpendingRow,
} from '@/lib/finance/spending'

/**
 * Reports cash flow loaders, session-free (moved from actions/finance/cashflow.ts
 * and actions/finance/reports.ts). The Reports screen, the dashboard and the
 * finance API all call these, so an agent's October equals the screen's.
 */

/** Every month back to the ledger start; the chart pages through them 13 at a time. */
export const CHART_MONTHS = 36

export interface CashflowResult {
  /** Inclusive period the Sankey covers, `YYYY-MM-DD`. */
  from: string
  to: string
  /** Last CHART_MONTHS months ascending, ending this month; months with no rows are zero. */
  months: CashflowMonth[]
  sankey: SankeyGraph
  /** Signed income, spending and net for `from`–`to`; refunds lower spending. */
  totals: CashflowTotals
}

export function utcDay(day: string): Date {
  // Strict: 2026-02-30 is an error, never March 2.
  if (!isCalendarDay(day)) throw new Error('Invalid date')
  return new Date(`${day}T00:00:00.000Z`)
}

/** Counted, non-excluded rows in [start, end) in the base currency, transfers included. */
async function cashflowRows(
  userId: string,
  start: Date,
  end: Date
): Promise<(CashflowRow & { description: string })[]> {
  const [txns, accounts, rates] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        userId,
        ...countedInReports(),
        isExcluded: false,
        date: { gte: start, lt: end },
      },
      select: {
        date: true,
        accountId: true,
        amount: true,
        categoryId: true,
        isTransfer: true,
        description: true,
        category: { select: { type: true } },
      },
    }),
    prisma.account.findMany({ where: { userId }, select: { id: true, currency: true } }),
    getExchangeRates(),
  ])

  // Each amount in the base currency by its account's currency, as the saving
  // report converts, so a USD purchase is not summed as if it were CAD.
  const rows = toSavingRows(txns, new Map(accounts.map((a) => [a.id, a.currency])), rates)
  return rows.map((r, i) => ({ ...r, description: txns[i]!.description }))
}

async function namesFor(userId: string) {
  const [groups, categories] = await Promise.all([
    prisma.categoryGroup.findMany({ where: { userId }, select: { id: true, name: true } }),
    prisma.category.findMany({
      where: { userId },
      select: { id: true, name: true, groupId: true },
    }),
  ])
  return { groups, categories }
}

/** The last `count` months ascending, ending this month, zero-filled. */
function monthSeries(rows: CashflowRow[], thisMonth: string, count: number): CashflowMonth[] {
  const byMonth = new Map(cashflowByMonth(rows).map((m) => [m.month, m]))
  return Array.from({ length: count }, (_, i) => {
    const month = addMonths(thisMonth, i - (count - 1))
    return byMonth.get(month) ?? { month, income: 0, expense: 0, net: 0, savingsRate: null }
  })
}

/**
 * Cash flow for the Reports screen: income against expense for the last
 * CHART_MONTHS months (this month in the user's time zone), and the Sankey for `from`–`to`
 * (inclusive, `YYYY-MM-DD`).
 */
export async function loadCashflow(
  userId: string,
  { from, to }: { from: string; to: string }
): Promise<CashflowResult> {
  const fromDate = utcDay(from)
  const toDate = utcDay(to)
  if (fromDate > toDate) throw new Error('Invalid period')

  const thisMonth = monthInZone(new Date(), await readTimeZone(userId))
  const chartStart = utcDay(`${addMonths(thisMonth, -(CHART_MONTHS - 1))}-01`)
  const chartEnd = utcDay(`${addMonths(thisMonth, 1)}-01`)
  const periodEnd = new Date(toDate.getTime() + 86_400_000)
  const start = fromDate < chartStart ? fromDate : chartStart
  const end = periodEnd > chartEnd ? periodEnd : chartEnd

  const [rows, { groups, categories }] = await Promise.all([
    cashflowRows(userId, start, end),
    namesFor(userId),
  ])

  const periodRows = rows.filter((r) => r.date >= fromDate && r.date < periodEnd)

  return {
    from,
    to,
    months: monthSeries(
      rows.filter((r) => r.date >= chartStart && r.date < chartEnd),
      thisMonth,
      CHART_MONTHS
    ),
    sankey: sankey(periodRows, groups, categories),
    totals: cashflowTotals(periodRows),
  }
}

/** Income, expenses, net and savings rate for the last `count` months, ending this month. */
export async function loadCashflowMonths(userId: string, count: number): Promise<CashflowMonth[]> {
  const thisMonth = monthInZone(new Date(), await readTimeZone(userId))
  const start = utcDay(`${addMonths(thisMonth, -(count - 1))}-01`)
  const end = utcDay(`${addMonths(thisMonth, 1)}-01`)
  return monthSeries(await cashflowRows(userId, start, end), thisMonth, count)
}

export interface SpendingResult {
  from: string
  to: string
  by: SpendingBy
  /** Same signed sums as Reports cash flow for the period. */
  totals: CashflowTotals
  rows: SpendingRow[]
}

/**
 * Spending for `from`–`to` by category, group or merchant. Category and group
 * rows are the Reports ranked list (the Sankey's expense side); merchant rows
 * apply the same income and expense rules to each row's description.
 */
export async function loadSpending(
  userId: string,
  { from, to, by }: { from: string; to: string; by: SpendingBy }
): Promise<SpendingResult> {
  const fromDate = utcDay(from)
  const toDate = utcDay(to)
  if (fromDate > toDate) throw new Error('Invalid period')
  const end = new Date(toDate.getTime() + 86_400_000)

  const rows = await cashflowRows(userId, fromDate, end)
  const totals = cashflowTotals(rows)
  if (by === 'merchant') {
    return { from, to, by, totals, rows: spendingByMerchant(rows) }
  }
  const { groups, categories } = await namesFor(userId)
  return { from, to, by, totals, rows: spendingFromGraph(sankey(rows, groups, categories), by) }
}

/**
 * Cashflow summary for a month, in the base currency (the dashboard's spending
 * card, and Reports' monthly figures), by the same rules as Reports cash flow
 * (cashflowSummary). `setAside` is the part of the expense that funds a Build
 * or Goals line; Reports counts it as money out, the spending card leaves it out.
 */
export async function loadCashflowSummary(userId: string, month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Invalid month format')

  const [transactions, baseAmount] = await Promise.all([
    prisma.transaction.findMany({
      where: {
        userId,
        ...countedInReports(),
        date: { gte: utcDay(`${month}-01`), lt: utcDay(`${addMonths(month, 1)}-01`) },
        isExcluded: false,
        isTransfer: false,
      },
      include: {
        category: { include: { group: { select: { id: true, budgetLevel: true } } } },
      },
    }),
    loadBaseAmount(userId),
  ])

  const rows = transactions.map((t) => {
    const c = t.category
    return {
      date: t.date,
      amount: baseAmount(t.accountId, t.amount, t.date),
      categoryId: t.categoryId,
      categoryType: c?.type ?? null,
      setAside: c !== null && transferCategories(c.group ? [c.group] : [], [c]).length > 0,
    }
  })
  return { month, ...cashflowSummary(rows) }
}

export type CashflowSummary = Awaited<ReturnType<typeof loadCashflowSummary>>
