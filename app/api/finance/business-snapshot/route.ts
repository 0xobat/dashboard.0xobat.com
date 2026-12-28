import { financeRead } from '@/lib/finance/api-handler'
import { NoQuery, queryOf } from '@/lib/finance/api-schemas'
import { toApiBusinessView } from '@/lib/finance/business'
import { loadBusinessView } from '@/lib/finance/business-snapshots'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/business-snapshot — read (get_business_snapshot). The
 * latest Venn snapshot with its age, staleness (over 24 hours), this period's
 * figures and business runway. Same view as the Business screen.
 */
export async function GET(request: Request) {
  return financeRead(request, 'Business snapshot', NoQuery, queryOf(request), async (userId) =>
    toApiBusinessView(await loadBusinessView(userId))
  )
}
