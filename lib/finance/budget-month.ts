import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { countedInReports, loadBaseAmount } from '@/lib/finance/queries'
import { isCalendarDay } from '@/lib/finance/calendar-day'
import { PAIR_DAYS } from '@/lib/finance/saving'
import {
  addMonths,
  archivedCategories,
  buildBudgetMonth,
  rolloverStart,
  selectBudgetCategories,
  type BudgetMonth,
  type MonthActual,
} from '@/lib/finance/budget'
import {
  allowanceCategoryIds,
  buildBuckets,
  movesOnce,
  transferCategories,
  type BudgetBucketView,
} from '@/lib/finance/budget-buckets'

/**
 * The Budget screen's month, session-free (moved from actions/finance/budget.ts).
 * The screen, the dashboard and the finance API's get_budget all call it.
 */

export const BUDGET_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export function assertMonth(month: string): void {
  if (typeof month !== 'string' || !BUDGET_MONTH_RE.test(month))
    throw new Error('Invalid month format')
}

/** First day of a 'YYYY-MM' month as a UTC date (the `budgets.month` column). */
export function monthStart(month: string): Date {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 1, 1))
}

const monthKey = (d: Date) => d.toISOString().slice(0, 7)

export interface BudgetGroupMember {
  id: string
  name: string
  /** Spent (expense) or received (income) this month. */
  actual: number
}

export interface BudgetMonthResult extends BudgetMonth {
  /** True when any line has a budget for the month, its own or carried. */
  hasBudgets: boolean
  /** Categories inside each group line, keyed by group id. */
  members: Record<string, BudgetGroupMember[]>
  /** The Budget screen's groups: Fixed, Build, Goals, Spending, always in that order. */
  buckets: BudgetBucketView[]
  /** Money out this month with no category: in no line, so missing from every total above. */
  uncategorized: { count: number; total: number }
}

/**
 * The rows a budget actual sums: counted in reports, not hidden, not a
 * transfer, with a category, dated in [gte, lt). Pending rows count.
 */
export function budgetActualsWhere(
  userId: string,
  gte: Date,
  lt: Date
): Prisma.TransactionWhereInput {
  return {
    userId,
    ...countedInReports(),
    date: { gte, lt },
    isExcluded: false,
    isTransfer: false,
    categoryId: { not: null },
  }
}

/** Money out that a budget actual would count, were it given a category. */
export function uncategorizedSpendWhere(
  userId: string,
  gte: Date,
  lt: Date
): Prisma.TransactionWhereInput {
  return { ...budgetActualsWhere(userId, gte, lt), categoryId: null, amount: { lt: 0 } }
}

/**
 * The rows a Build or Goals line sums. As budgetActualsWhere, but transfer
 * rows count: moving the money is the point, and Plaid flags many of them.
 */
export function bucketTransfersWhere(
  userId: string,
  gte: Date,
  lt: Date,
  categoryIds: string[]
): Prisma.TransactionWhereInput {
  return {
    userId,
    ...countedInReports(),
    date: { gte, lt },
    isExcluded: false,
    categoryId: { in: categoryIds },
  }
}

const GROUP_SELECT = {
  id: true,
  name: true,
  type: true,
  budgetLevel: true,
  sortOrder: true,
  isActive: true,
} as const

const CATEGORY_SELECT = {
  id: true,
  name: true,
  type: true,
  groupId: true,
  variability: true,
  bucket: true,
  rollover: true,
  excludeFromBudget: true,
  sortOrder: true,
  isActive: true,
} as const

/** A date window [gte, lt). */
export interface BudgetWindow {
  gte: Date
  lt: Date
}

/** The window of a 'YYYY-MM' month. */
export function monthWindow(month: string): BudgetWindow {
  return { gte: monthStart(month), lt: monthStart(addMonths(month, 1)) }
}

/**
 * The window a transactions filter picks budget categories for. A `from`/`to`
 * range (the weekly allowance link) widens to the start of `from`'s month, the
 * window the allowance itself uses; a month is that month; nothing is all time.
 */
export function filterWindow(f: { month?: string; from?: string; to?: string }): BudgetWindow {
  if (f.from && f.to && isCalendarDay(f.from) && isCalendarDay(f.to)) {
    return {
      gte: monthStart(f.from.slice(0, 7)),
      lt: new Date(new Date(`${f.to}T00:00:00.000Z`).getTime() + 86_400_000),
    }
  }
  if (f.month && BUDGET_MONTH_RE.test(f.month)) return monthWindow(f.month)
  return { gte: new Date(0), lt: new Date(8.64e15) }
}

/**
 * The one category selection every budget loader uses (Budget screen, weekly
 * allowance, Dashboard budget card, Monthly review, the flexible transactions
 * filter): active groups and categories, plus any hidden category with counted
 * rows (budgetActualsWhere) in `window`, so its spending is summed as Reports
 * sums it. See selectBudgetCategories.
 */
export async function loadBudgetCategories(userId: string, window: BudgetWindow) {
  const [groups, categories, used] = await Promise.all([
    prisma.categoryGroup.findMany({ where: { userId }, select: GROUP_SELECT }),
    prisma.category.findMany({ where: { userId }, select: CATEGORY_SELECT }),
    prisma.transaction.groupBy({
      by: ['categoryId'],
      where: {
        ...budgetActualsWhere(userId, window.gte, window.lt),
        category: { isActive: false },
      },
    }),
  ])
  const selected = selectBudgetCategories(
    groups,
    categories,
    used.map((u) => u.categoryId).filter((id): id is string => id !== null)
  )
  return { ...selected, all: { groups, categories } }
}

/** Ids of the categories whose rows the weekly allowance counts for `window`. */
export async function loadAllowanceCategoryIds(
  userId: string,
  window: BudgetWindow
): Promise<string[]> {
  const { groups, categories } = await loadBudgetCategories(userId, window)
  return allowanceCategoryIds(groups, categories)
}

/**
 * One budget month: groups, categories, stored budget lines (this month and
 * every earlier one, for rollover) and counted actuals, passed through
 * `buildBudgetMonth`.
 */
export async function loadBudgetMonth(userId: string, month: string): Promise<BudgetMonthResult> {
  assertMonth(month)

  const [{ groups, categories, all }, budgets] = await Promise.all([
    loadBudgetCategories(userId, monthWindow(month)),
    prisma.budget.findMany({
      where: { userId, month: { lte: monthStart(month) } },
      select: { month: true, categoryId: true, groupId: true, amount: true },
    }),
  ])

  const budgetRows = budgets.map((b) => ({
    month: monthKey(b.month),
    categoryId: b.categoryId,
    groupId: b.groupId,
    amount: Number(b.amount),
  }))

  // Actuals from where rollover starts (the earliest budgeted month, but no
  // earlier than this January) through this month. Budget rows load with no
  // lower bound, since an older row can still carry into this month.
  const earliest = budgetRows.reduce((min, b) => (b.month < min ? b.month : min), month)
  const from = rolloverStart(earliest, month)
  const { gte, lt } = monthWindow(month)
  const transferIds = transferCategories(all.groups, all.categories).map((c) => c.id)
  // A few days either side, so a transfer that straddles the month's edge still
  // pairs with its other half (movesOnce).
  const pad = PAIR_DAYS * 86_400_000
  const [rows, movedRows, accounts, baseAmount, loose] = await Promise.all([
    prisma.transaction.findMany({
      where: budgetActualsWhere(userId, monthStart(from), monthStart(addMonths(month, 1))),
      select: { date: true, accountId: true, amount: true, categoryId: true },
    }),
    prisma.transaction.findMany({
      where: bucketTransfersWhere(
        userId,
        new Date(gte.getTime() - pad),
        new Date(lt.getTime() + pad),
        transferIds
      ),
      select: { date: true, accountId: true, amount: true, categoryId: true },
    }),
    prisma.account.findMany({ where: { userId }, select: { id: true, role: true } }),
    loadBaseAmount(userId),
    prisma.transaction.findMany({
      where: uncategorizedSpendWhere(userId, gte, lt),
      select: { date: true, accountId: true, amount: true },
    }),
  ])

  // Base currency, as the rest of the money on screen is.
  const sums = new Map<string, MonthActual>()
  for (const r of rows) {
    const m = monthKey(r.date)
    const k = `${m}|${r.categoryId}`
    const amount = baseAmount(r.accountId, r.amount, r.date)
    const hit = sums.get(k)
    if (hit) hit.amount += amount
    else sums.set(k, { month: m, categoryId: r.categoryId!, amount })
  }
  const monthly = [...sums.values()]
  const actuals = monthly.filter((a) => a.month === month)

  const built = buildBudgetMonth({
    month,
    groups,
    categories,
    budgets: budgetRows,
    actuals,
    priorMonths: monthly.filter((a) => a.month < month),
    archived: archivedCategories(all.categories, categories),
  })

  const signedThisMonth = new Map(actuals.map((a) => [a.categoryId, a.amount]))
  const members: Record<string, BudgetGroupMember[]> = {}
  for (const section of built.sections) {
    for (const line of section.lines) {
      if (line.kind !== 'group') continue
      members[line.id] = categories
        .filter((c) => c.groupId === line.id && !c.excludeFromBudget)
        .filter((c) => c.type !== 'TRANSFER' && c.type !== 'INVESTMENT')
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        .map((c) => {
          const signed = signedThisMonth.get(c.id) ?? 0
          const actual = Math.round((c.type === 'INCOME' ? signed : -signed) * 100) / 100
          return { id: c.id, name: c.name, actual }
        })
    }
  }

  const buckets = buildBuckets({
    month,
    sections: built.sections,
    groups: all.groups,
    categories: all.categories,
    budgets: budgetRows,
    moved: movesOnce(
      movedRows.map((r) => ({
        date: r.date,
        accountId: r.accountId,
        categoryId: r.categoryId!,
        amount: baseAmount(r.accountId, r.amount, r.date),
      })),
      new Map(accounts.map((a) => [a.id, a.role]))
    ).filter((r) => r.date >= gte && r.date < lt),
  })

  return {
    ...built,
    buckets,
    hasBudgets: [...built.sections, ...buckets].some((s) => s.lines.some((l) => l.hasBudget)),
    members,
    uncategorized: {
      count: loose.length,
      total:
        Math.round(
          loose.reduce((sum, r) => sum - baseAmount(r.accountId, r.amount, r.date), 0) * 100
        ) / 100,
    },
  }
}
