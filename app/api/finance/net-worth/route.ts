import { readTimeZone } from '@/lib/finance/user-settings'
import { z } from 'zod'

import { financeRead } from '@/lib/finance/api-handler'
import { queryOf } from '@/lib/finance/api-schemas'
import { getNetWorthHistory } from '@/lib/finance/queries'
import { loadNetWorth } from '@/lib/finance/net-worth'
import { comparableMonthEnds } from '@/lib/finance/net-worth-live'
import { monthInZone } from '@/lib/finance/snapshot-months'

export const dynamic = 'force-dynamic'

const Query = z.object({ months: z.coerce.number().int().min(1).max(120).default(24) }).strict()

/**
 * GET /api/finance/net-worth — read (get_net_worth_history). The headline
 * (today's total from account balances and its change since the last
 * month-end, as the Accounts screen shows) plus the month-end history, newest
 * first.
 */
export async function GET(request: Request) {
  return financeRead(request, 'Net worth', Query, queryOf(request), async (userId, q) => {
    const [headline, history, timeZone] = await Promise.all([
      loadNetWorth(userId),
      getNetWorthHistory(userId, q.months),
      readTimeZone(userId),
    ])
    const monthEnds = comparableMonthEnds(history, monthInZone(new Date(), timeZone))
    return { ...headline, history: monthEnds.map((h) => ({ month: h.month, total: h.total })) }
  })
}
