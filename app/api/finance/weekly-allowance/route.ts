import { financeRead } from '@/lib/finance/api-handler'
import { NoQuery, queryOf } from '@/lib/finance/api-schemas'
import { loadWeeklyAllowance } from '@/lib/finance/weekly-allowance-load'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/weekly-allowance — read (get_weekly_allowance). Left to
 * spend this week from the flexible budget, as on the Home card. Figures and
 * dates only, no bank text.
 */
export async function GET(request: Request) {
  return financeRead(request, 'Weekly allowance', NoQuery, queryOf(request), (userId) =>
    loadWeeklyAllowance(userId)
  )
}
