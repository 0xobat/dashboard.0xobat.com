import { NextResponse } from 'next/server'

import { financeRead } from '@/lib/finance/api-handler'
import { guardFinanceRequest } from '@/lib/finance/api-auth'
import { MonthParam } from '@/lib/finance/api-schemas'
import { resolveFinanceUserId } from '@/lib/finance/queries'
import { assertReviewableMonth, loadMonthlyReview } from '@/lib/finance/review'
import { readTimeZone } from '@/lib/finance/user-settings'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/reviews/{month} — read (get_monthly_review). The saved
 * figures when the month is reviewed, else computed now (`saved` says which).
 */
export async function GET(request: Request, { params }: { params: Promise<{ month: string }> }) {
  const denied = guardFinanceRequest(request, 'ro')
  if (denied) return denied
  const { month } = await params
  if (new URL(request.url).searchParams.size > 0) {
    return NextResponse.json(
      { error: 'This route takes no query parameters', code: 'INVALID_REQUEST' },
      { status: 400 }
    )
  }
  const parsed = MonthParam.safeParse({ month })
  if (parsed.success) {
    // "Finished" is read in the user's time zone. Without a user, financeRead
    // below reports why.
    const timeZone = await resolveFinanceUserId()
      .then((userId) => readTimeZone(userId))
      .catch(() => null)
    try {
      if (timeZone) assertReviewableMonth(parsed.data.month, timeZone)
    } catch (error) {
      return NextResponse.json(
        { error: (error as Error).message, code: 'MONTH_NOT_REVIEWABLE' },
        { status: 400 }
      )
    }
  }
  return financeRead(request, 'Monthly review', MonthParam, { month }, (userId, q) =>
    loadMonthlyReview(userId, q.month)
  )
}
