import { readTimeZone } from '@/lib/finance/user-settings'
import { financeRead } from '@/lib/finance/api-handler'
import { CashFlowQuery, queryOf } from '@/lib/finance/api-schemas'
import { loadCashflowMonths } from '@/lib/finance/cashflow-report'
import { windowSavingsRate } from '@/lib/finance/cashflow'
import { monthInZone } from '@/lib/finance/snapshot-months'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/cash-flow?months=N — read (get_cash_flow). Income, expenses,
 * net and savings rate per month, the last N months ending this month (the
 * current one is partial), with the savings rate over the complete months.
 */
export async function GET(request: Request) {
  return financeRead(request, 'Cash flow', CashFlowQuery, queryOf(request), async (userId, q) => {
    const months = await loadCashflowMonths(userId, q.months)
    const currentMonth = monthInZone(new Date(), await readTimeZone(userId))
    return {
      months,
      currentMonth,
      savingsRateCompleteMonths: windowSavingsRate(months, currentMonth),
    }
  })
}
