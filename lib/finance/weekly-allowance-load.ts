import { readTimeZone } from '@/lib/finance/user-settings'
import { prisma } from '@/lib/prisma'
import { loadBaseAmount } from '@/lib/finance/queries'
import {
  budgetActualsWhere,
  loadAllowanceCategoryIds,
  loadBudgetMonth,
  monthWindow,
} from '@/lib/finance/budget-month'
import { allowanceTotals } from '@/lib/finance/budget-buckets'
import {
  addDays,
  dayInZone,
  splitSpent,
  weekWindow,
  weeklyAllowance,
  type WeeklyAllowance,
} from '@/lib/finance/weekly-allowance'

const utcDay = (day: string) => new Date(`${day}T00:00:00.000Z`)

/**
 * This week's flexible allowance, session-free. The Home card, the finance
 * API and the MCP tool get_weekly_allowance all call it. The flexible budget
 * and rollover are the Budget screen's Spending lines less the non-monthly ones
 * (allowanceTotals), so money set aside in Build or Goals never counts. The
 * spent figures sum the same rows (budgetActualsWhere, base currency) over the
 * same categories (the month's loadBudgetCategories, hidden ones with rows
 * included), so they add up to those lines' actual.
 */
export async function loadWeeklyAllowance(
  userId: string,
  now: Date = new Date()
): Promise<WeeklyAllowance> {
  const today = dayInZone(now, await readTimeZone(userId))
  const w = weekWindow(today)

  const [budget, flexibleIds, baseAmount] = await Promise.all([
    loadBudgetMonth(userId, w.month),
    loadAllowanceCategoryIds(userId, monthWindow(w.month)),
    loadBaseAmount(userId),
  ])
  const flexible = allowanceTotals(budget)

  const rows =
    flexibleIds.length === 0
      ? []
      : await prisma.transaction.findMany({
          where: {
            ...budgetActualsWhere(userId, utcDay(w.monthStart), utcDay(addDays(today, 1))),
            categoryId: { in: flexibleIds },
          },
          select: { date: true, accountId: true, amount: true },
        })

  const spent = splitSpent(
    rows.map((r) => ({
      date: r.date.toISOString().slice(0, 10),
      amount: baseAmount(r.accountId, r.amount, r.date),
    })),
    w
  )

  return weeklyAllowance({
    today,
    flexibleBudget: flexible.budget,
    flexibleRolloverIn: flexible.rolloverIn,
    ...spent,
  })
}
