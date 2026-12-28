'use server'

import { readTimeZone } from '@/lib/finance/user-settings'
import type { AccountRole } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getCurrentUserId } from './auth'
import { countedInReports } from '@/lib/finance/queries'
import { addMonths } from '@/lib/finance/budget'
import { monthInZone } from '@/lib/finance/snapshot-months'
import { convertWithRates, BASE_CURRENCY } from '@/lib/finance/currency'
import { getExchangeRates } from '@/lib/finance/fx-rates'
import {
  PAIR_DAYS,
  investmentGrowth,
  savingFlowRows,
  savingFlows,
  savingTotals,
  toSavingRows,
  type InvestmentGrowth,
  type SavingMonth,
  type SavingTotals,
} from '@/lib/finance/saving'

/** Months in the Reports chart, ending this month. */
const CHART_MONTHS = 12
const DAY_MS = 86_400_000

export interface SavingInvestingResult {
  /** This month, 'YYYY-MM', in the user's time zone. */
  currentMonth: string
  /** The last 12 months ascending, ending with this partial month. */
  months: SavingMonth[]
  /** The 12 complete months before this one. */
  lastYear: SavingTotals & { from: string; to: string }
  /** Investment growth against deposits over the same 12 complete months. */
  growth: InvestmentGrowth
  /** False when no account is marked as savings or investment. */
  hasSavingAccounts: boolean
}

function monthStart(month: string): Date {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 1, 1))
}

/** Saving and investing by month, for Reports and the dashboard. */
export async function getSavingInvesting(): Promise<SavingInvestingResult> {
  const userId = await getCurrentUserId()
  const currentMonth = monthInZone(new Date(), await readTimeZone(userId))
  const firstChart = addMonths(currentMonth, -(CHART_MONTHS - 1))
  const firstYear = addMonths(currentMonth, -12)
  const lastYearMonths = Array.from({ length: 12 }, (_, i) => addMonths(firstYear, i))
  const chartMonths = Array.from({ length: CHART_MONTHS }, (_, i) => addMonths(firstChart, i))

  // A few days either side so a transfer that straddles the edge still pairs.
  const from = new Date(monthStart(firstYear).getTime() - PAIR_DAYS * DAY_MS)
  const to = new Date(monthStart(addMonths(currentMonth, 1)).getTime() + PAIR_DAYS * DAY_MS)

  const [accounts, txns, rates] = await Promise.all([
    prisma.account.findMany({
      where: { userId },
      select: { id: true, role: true, currency: true, closedAt: true },
    }),
    prisma.transaction.findMany({
      where: { userId, ...countedInReports(), isExcluded: false, date: { gte: from, lt: to } },
      select: {
        date: true,
        accountId: true,
        amount: true,
        categoryId: true,
        isTransfer: true,
        category: { select: { type: true } },
      },
    }),
    getExchangeRates(),
  ])

  const roles = new Map<string, AccountRole>(accounts.map((a) => [a.id, a.role]))
  // Deposits in the base currency, like the balances growth is measured against.
  const rows = toSavingRows(txns, new Map(accounts.map((a) => [a.id, a.currency])), rates)

  const all = savingFlows(rows, roles, [...lastYearMonths, currentMonth])
  const byMonth = new Map(all.map((m) => [m.month, m]))
  const months = chartMonths.map((m) => byMonth.get(m)!)
  const yearFlows = all.filter((m) => m.month < currentMonth)
  const totals = savingTotals(yearFlows)

  // Month-end balances of investment accounts, base currency.
  const investment = accounts.filter((a) => a.role === 'INVESTMENT')
  const snapshots = investment.length
    ? await prisma.nWSnapshot.findMany({
        where: {
          userId,
          accountId: { in: investment.map((a) => a.id) },
          month: { lte: addMonths(currentMonth, -1) },
        },
        select: { accountId: true, month: true, balance: true },
      })
    : []
  const currencyOf = new Map(investment.map((a) => [a.id, a.currency ?? BASE_CURRENCY]))
  const balances = new Map<string, Map<string, number>>()
  for (const s of snapshots) {
    const value = convertWithRates(
      Number(s.balance),
      currencyOf.get(s.accountId) ?? BASE_CURRENCY,
      BASE_CURRENCY,
      rates,
      s.month
    )
    const m = balances.get(s.accountId) ?? new Map<string, number>()
    m.set(s.month, value)
    balances.set(s.accountId, m)
  }
  const closed = new Map(
    investment
      .filter((a) => a.closedAt)
      .map((a) => [a.id, a.closedAt!.toISOString().slice(0, 7)] as const)
  )
  const growth = investmentGrowth(
    totals.invested,
    investment.map((a) => a.id),
    balances,
    lastYearMonths,
    closed,
    savingFlowRows(rows, roles)
  )

  return {
    currentMonth,
    months,
    lastYear: { ...totals, from: lastYearMonths[0]!, to: lastYearMonths[11]! },
    growth,
    hasSavingAccounts: accounts.some((a) => a.role !== 'SPENDING'),
  }
}
