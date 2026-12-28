import { financeWrite, reviewableOrFailure, writeOk } from '@/lib/finance/api-handler'
import { ReviewNotesBody } from '@/lib/finance/api-schemas'
import { saveReviewNotes } from '@/lib/finance/review'

export const dynamic = 'force-dynamic'

/**
 * PUT /api/finance/reviews/{month}/notes — write, RW key (save_review_notes).
 * Saves the notes; whether the month is reviewed does not change.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ month: string }> }) {
  const { month } = await params
  return financeWrite(request, 'Save review notes', ReviewNotesBody, async (ctx) => {
    const bad = await reviewableOrFailure(ctx.userId, month)
    if (bad) return bad
    const out = await saveReviewNotes(ctx.userId, month, ctx.body.notes, ctx.actor)
    return writeOk({ month: out.month, notes: out.notes }, out.auditId)
  })
}
