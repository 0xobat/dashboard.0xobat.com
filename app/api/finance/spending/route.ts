import { financeRead } from '@/lib/finance/api-handler'
import { SpendingQuery, queryOf } from '@/lib/finance/api-schemas'
import { loadSpending } from '@/lib/finance/cashflow-report'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/spending?from&to&by=category|group|merchant — read
 * (get_spending). Category and group rows are the Reports cash flow ranked
 * list for the same period; totals are its income, expense and net.
 */
export async function GET(request: Request) {
  return financeRead(request, 'Spending', SpendingQuery, queryOf(request), (userId, q) =>
    loadSpending(userId, q)
  )
}
