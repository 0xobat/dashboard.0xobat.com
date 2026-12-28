'use server'

import { getCurrentUserId } from './auth'
import {
  getSpendingByCategory,
  getSavingsRate as getSavingsRateForUser,
  type SavingsRate,
} from '@/lib/finance/queries'
import { loadCashflowSummary } from '@/lib/finance/cashflow-report'

/**
 * Cashflow summary for a month by category type, in the base currency.
 *
 * Delegates to lib/finance/cashflow-report.ts loadCashflowSummary — one
 * implementation, shared with the finance API.
 */
export async function getCashflowSummary(month: string) {
  const userId = await getCurrentUserId()
  return loadCashflowSummary(userId, month)
}

/**
 * Get category breakdown for a month
 *
 * Delegates to lib/finance/queries.ts getSpendingByCategory.
 */
export async function getCategoryBreakdown(month: string) {
  const userId = await getCurrentUserId()
  return getSpendingByCategory(userId, month)
}

/**
 * Trailing savings rate over completed months.
 *
 * Delegates to lib/finance/queries.ts getSavingsRate — see there for why this
 * is not month-to-date.
 */
export async function getSavingsRate(): Promise<SavingsRate> {
  const userId = await getCurrentUserId()
  return getSavingsRateForUser(userId)
}
