import { financeRead } from '@/lib/finance/api-handler'
import { NoQuery, queryOf } from '@/lib/finance/api-schemas'
import { loadOverview } from '@/lib/finance/overview'

export const dynamic = 'force-dynamic'

/** GET /api/finance/overview — read. The dashboard's figures in one call (get_overview). */
export async function GET(request: Request) {
  return financeRead(request, 'Overview', NoQuery, queryOf(request), (userId) =>
    loadOverview(userId)
  )
}
