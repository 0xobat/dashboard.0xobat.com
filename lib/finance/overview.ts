import { readTimeZone } from '@/lib/finance/user-settings'
import { addMonths } from '@/lib/finance/budget'
import { monthInZone } from '@/lib/finance/snapshot-months'
import { loadCashflowSummary } from '@/lib/finance/cashflow-report'
import { spendTotals } from '@/lib/finance/budget-buckets'
import { loadBudgetMonth } from '@/lib/finance/budget-month'
import { countUncategorizedTransactions } from '@/lib/finance/queries'
import { loadNetWorth } from '@/lib/finance/net-worth'
import { loadRecurringMonth } from '@/lib/finance/recurring-month'
import { loadPersonalRunway } from '@/lib/finance/personal-runway'
import { listGoalViews } from '@/lib/finance/goals'
import { reviewNoticeFor } from '@/lib/finance/review'
import { loadAccounts } from '@/lib/finance/accounts'
import { loadBusinessView } from '@/lib/finance/business-snapshots'
import { shapeOverview, type Overview } from '@/lib/finance/overview-shape'

export type { Overview } from '@/lib/finance/overview-shape'

/**
 * The dashboard's figures in one read (the finance API's get_overview). Each
 * part calls the loader its dashboard widget uses, so the numbers match.
 */
export async function loadOverview(userId: string, now = new Date()): Promise<Overview> {
  const timeZone = await readTimeZone(userId)
  const month = monthInZone(now, timeZone)
  const previous = addMonths(month, -1)

  const [
    current,
    last,
    budget,
    netWorth,
    recurring,
    runway,
    goals,
    reviewCount,
    notice,
    accounts,
    business,
  ] = await Promise.all([
    loadCashflowSummary(userId, month),
    loadCashflowSummary(userId, previous),
    loadBudgetMonth(userId, month),
    loadNetWorth(userId, now),
    loadRecurringMonth(userId, month),
    loadPersonalRunway(userId),
    listGoalViews(userId),
    countUncategorizedTransactions(userId, month),
    reviewNoticeFor(userId),
    loadAccounts(userId),
    loadBusinessView(userId, now),
  ])

  return shapeOverview(
    {
      month,
      previous,
      current,
      last,
      budget: { expense: spendTotals(budget.buckets) },
      netWorth,
      recurring,
      runway,
      goals,
      reviewCount,
      monthToReview: notice?.month ?? null,
      accounts,
      business,
    },
    now,
    timeZone
  )
}
