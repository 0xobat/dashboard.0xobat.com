import { financeWrite, reviewableOrFailure, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { ReviewedBody } from '@/lib/finance/api-schemas'
import { MonthCloseBlockedError } from '@/lib/finance/month-close'
import { markReviewed } from '@/lib/finance/review'

export const dynamic = 'force-dynamic'

/**
 * POST /api/finance/reviews/{month}/reviewed — write, RW key (mark_month_reviewed).
 * markReviewed takes the month's balance lock and saves the figures as they
 * stand (kept from an earlier review unless `recalculate`). `notes` omitted
 * keeps the saved notes. While anything blocks the close (a connection to
 * reconnect or sync, an account with no month-end balance) it refuses with
 * CLOSE_BLOCKED, the blockers named in `error` and listed in `blockers`.
 */
export async function POST(request: Request, { params }: { params: Promise<{ month: string }> }) {
  const { month } = await params
  return financeWrite(request, 'Mark month reviewed', ReviewedBody, async (ctx) => {
    const bad = await reviewableOrFailure(ctx.userId, month)
    if (bad) return bad
    let out: Awaited<ReturnType<typeof markReviewed>>
    try {
      out = await markReviewed(
        ctx.userId,
        month,
        ctx.body.notes,
        { recalculate: ctx.body.recalculate },
        ctx.actor
      )
    } catch (error) {
      if (error instanceof MonthCloseBlockedError) {
        return writeFailure({
          code: 'CLOSE_BLOCKED',
          error: error.message,
          details: { blockers: error.blockers },
        })
      }
      throw error
    }
    return writeOk({ month: out.month, reviewedAt: out.reviewedAt }, out.auditId)
  })
}
