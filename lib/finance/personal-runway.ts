import type { AccountType } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { balanceToday } from '@/lib/finance/account-status'
import { loadAccounts } from '@/lib/finance/accounts'
import { fixedCostCategoryIds } from '@/lib/finance/budget-buckets'
import { loadBudgetCategories } from '@/lib/finance/budget-month'
import {
  debtOwed,
  guardrails,
  isChequingAccount,
  personalRunway,
  type Guardrail,
  type PersonalRunway,
} from '@/lib/finance/guardrails'
import { countedInReports, loadBaseAmount } from '@/lib/finance/queries'
import { completeMonthsBefore } from '@/lib/finance/runway'
import { runwayBlocker, type RunwayBlocker } from '@/lib/finance/runway-blocker'
import { readSettings, type UserSettings } from '@/lib/finance/user-settings'

/**
 * Personal runway (spec section 7): the one definition the
 * Runway screen, Home, Reports and GET /api/finance/runway all read.
 */

/** Fixed costs window: trailing complete months. */
const FIXED_WINDOW_MONTHS = 3

export interface RunwayAccount {
  id: string
  name: string
  type: AccountType
  institution: string | null
  /** Balance in CAD; null when the account has no Plaid balance or snapshot. */
  balance: number | null
  source: 'live' | 'snapshot' | null
  countsAsRunway: boolean
}

export interface FixedCostCategory {
  id: string
  name: string
  /** Spent per month, aligned with `PersonalRunwayView.fixedMonths`. */
  byMonth: number[]
  average: number
}

export interface PersonalRunwayView {
  /** Cash and investment accounts that can count as runway. */
  accounts: RunwayAccount[]
  /** Sum of the runway accounts that have a balance. */
  runwayCash: number
  /** Runway accounts with no balance yet, by name: left out of `runwayCash`. */
  noBalance: string[]
  /** Why `runway.months` is null; null when it has an answer. */
  blocker: RunwayBlocker | null
  /** Complete months with fixed-cost rows, newest first. */
  fixedMonths: { month: string; total: number }[]
  fixedCategories: FixedCostCategory[]
  runway: PersonalRunway
  chequing: { names: string[]; balance: number | null }
  /** Owed across debt accounts; null when one has no balance yet. */
  creditBalance: number | null
  /** False leaves the line of credit check out of `guardrails`: nothing to pay off. */
  hasDebtAccount: boolean
  guardrails: Guardrail[]
  settings: UserSettings
  /** Cash accounts, for choosing the chequing account. */
  cashAccounts: { id: string; name: string }[]
}

/** Server-only: the caller resolves `userId` (session or finance API auth). */
export async function loadPersonalRunway(userId: string): Promise<PersonalRunwayView> {
  const settings = await readSettings(userId)

  const window = completeMonthsBefore(new Date(), FIXED_WINDOW_MONTHS, settings.timeZone)
  const oldest = window[window.length - 1]!
  const newest = window[0]!
  const [oy, om] = oldest.split('-').map(Number) as [number, number]
  const [ny, nm] = newest.split('-').map(Number) as [number, number]

  const fixedWindow = {
    gte: new Date(Date.UTC(oy, om - 1, 1)),
    lt: new Date(Date.UTC(ny, nm, 1)),
  }

  const [allAccounts, rows, anyRow, budgeted, baseAmount] = await Promise.all([
    loadAccounts(userId),
    prisma.transaction.findMany({
      where: {
        userId,
        ...countedInReports(),
        date: fixedWindow,
        isTransfer: false,
        isExcluded: false,
        category: { type: { in: ['FIXED', 'PERSONAL'] } },
      },
      select: {
        date: true,
        accountId: true,
        amount: true,
        category: { select: { id: true, name: true } },
      },
    }),
    // Any counted row in the window: tells "no finished month yet" from "no fixed costs".
    prisma.transaction.findMany({
      where: { userId, ...countedInReports(), date: fixedWindow },
      select: { id: true },
      take: 1,
    }),
    loadBudgetCategories(userId, fixedWindow),
    loadBaseAmount(userId),
  ])

  // The Accounts screen's balances (balanceToday), so both screens agree.
  const accounts = allAccounts.filter((a) => ['CASH', 'INVESTMENT', 'DEBT'].includes(a.type))
  const balances = new Map(accounts.map((a) => [a.id, balanceToday(a)]))
  const balanceOf = (id: string) => balances.get(id)?.baseBalance ?? null

  // Fixed costs (the Budget screen's Fixed bucket): signed sum per category per month in the base currency, shown as amount spent.
  const fixedIds = new Set(fixedCostCategoryIds(budgeted.groups, budgeted.categories))
  const sums = new Map<string, { name: string; byMonth: Map<string, number> }>()
  const seenMonths = new Set<string>()
  for (const r of rows) {
    if (!r.category || !fixedIds.has(r.category.id)) continue
    const month = r.date.toISOString().slice(0, 7)
    seenMonths.add(month)
    const entry = sums.get(r.category.id) ?? { name: r.category.name, byMonth: new Map() }
    entry.byMonth.set(
      month,
      (entry.byMonth.get(month) ?? 0) - baseAmount(r.accountId, r.amount, r.date)
    )
    sums.set(r.category.id, entry)
  }
  const months = window.filter((m) => seenMonths.has(m))
  const round2 = (n: number) => Math.round(n * 100) / 100

  const fixedCategories: FixedCostCategory[] = [...sums.entries()]
    .map(([id, { name, byMonth }]) => {
      const values = months.map((m) => round2(byMonth.get(m) ?? 0))
      const total = values.reduce((s, v) => s + v, 0)
      return {
        id,
        name,
        byMonth: values,
        average: months.length ? round2(total / months.length) : 0,
      }
    })
    .sort((a, b) => b.average - a.average)

  const fixedMonths = months.map((month, i) => ({
    month,
    total: round2(
      Math.max(
        0,
        fixedCategories.reduce((s, c) => s + (c.byMonth[i] ?? 0), 0)
      )
    ),
  }))

  const runwayAccounts: RunwayAccount[] = accounts
    .filter((a) => a.type === 'CASH' || a.type === 'INVESTMENT')
    .map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      institution: a.institution,
      balance: balanceOf(a.id),
      source: balances.get(a.id)?.source ?? null,
      countsAsRunway: a.countsAsRunway,
    }))

  const flagged = runwayAccounts.filter((a) => a.countsAsRunway)
  // An account with no balance is left out, not counted as $0.
  const withBalance = flagged.filter((a) => a.balance !== null)
  const runwayCash = round2(withBalance.reduce((s, a) => s + a.balance!, 0))
  // No flagged account with a balance means runway has no answer, not zero months.
  const runway = personalRunway({
    runwayCash: withBalance.length > 0 ? runwayCash : null,
    fixedByMonth: fixedMonths.map((m) => m.total),
  })
  const blocker = runwayBlocker({
    hasCompleteMonth: anyRow.length > 0,
    avgFixed: runway.avgFixed,
    flagged: flagged.map((a) => a.balance),
  })

  // Chequing: the chosen account, else every cash account named chequing.
  const chosen = settings.chequingAccountId
    ? accounts.filter((a) => a.id === settings.chequingAccountId)
    : accounts.filter(isChequingAccount)
  const chequingBalances = chosen.map((a) => balanceOf(a.id)).filter((b): b is number => b !== null)
  const chequing = {
    names: chosen.map((a) => a.name),
    balance: chequingBalances.length ? round2(chequingBalances.reduce((s, b) => s + b, 0)) : null,
  }

  const debts = accounts.filter((a) => a.type === 'DEBT')
  const creditBalance = debtOwed(debts.map((a) => balanceOf(a.id)))

  return {
    accounts: runwayAccounts,
    runwayCash,
    noBalance: flagged.filter((a) => a.balance === null).map((a) => a.name),
    blocker,
    fixedMonths,
    fixedCategories,
    runway,
    chequing,
    creditBalance,
    hasDebtAccount: debts.length > 0,
    // With no debt account the line of credit check does not apply, so it is
    // left out rather than shown as a pass.
    guardrails: guardrails({
      runwayMonths: runway.months,
      chequingBalance: chequing.balance,
      avgFixed: runway.avgFixed,
      creditBalance,
      settings,
    }).filter((g) => g.key !== 'credit' || debts.length > 0),
    settings,
    cashAccounts: accounts
      .filter((a) => a.type === 'CASH')
      .map((a) => ({ id: a.id, name: a.name })),
  }
}
