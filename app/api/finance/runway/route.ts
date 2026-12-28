import { financeRead } from '@/lib/finance/api-handler'
import { NoQuery, queryOf } from '@/lib/finance/api-schemas'
import { loadPersonalRunway } from '@/lib/finance/personal-runway'
import { loadBusinessView } from '@/lib/finance/business-snapshots'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/runway — read (get_runway). The Runway screen: personal
 * runway with its inputs and guardrails at the top level (unchanged), and the
 * business side under `business` (Venn cash over trailing 3-month net burn,
 * or burning: false when the business is not burning cash).
 */
export async function GET(request: Request) {
  return financeRead(request, 'Runway', NoQuery, queryOf(request), async (userId) => {
    const [personal, business] = await Promise.all([
      loadPersonalRunway(userId),
      loadBusinessView(userId),
    ])
    return {
      ...personal,
      business: {
        takenAt: business.snapshot?.takenAt ?? null,
        ageHours: business.ageHours,
        stale: business.stale,
        runway: business.runway,
      },
    }
  })
}
