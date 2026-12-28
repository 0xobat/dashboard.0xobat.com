'use server'

import { getCurrentUserId } from './auth'
import { loadCashflow, type CashflowResult } from '@/lib/finance/cashflow-report'

export type { CashflowResult } from '@/lib/finance/cashflow-report'

/**
 * Cash flow for the Reports screen. Delegates to lib/finance/cashflow-report.ts
 * loadCashflow — one implementation, shared with the finance API.
 */
export async function getCashflow({
  from,
  to,
}: {
  from: string
  to: string
}): Promise<CashflowResult> {
  const userId = await getCurrentUserId()
  return loadCashflow(userId, { from, to })
}
