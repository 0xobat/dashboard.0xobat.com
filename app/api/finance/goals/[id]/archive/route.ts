import { financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { EmptyBody } from '@/lib/finance/api-schemas'
import { archiveGoal } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/**
 * POST /api/finance/goals/{id}/archive — write, RW key (archive_goal). The
 * goal and its history stay; it leaves the active list. Nothing is deleted.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return financeWrite(request, 'Archive goal', EmptyBody, async (ctx) => {
    const out = await archiveGoal(ctx.userId, id, ctx.actor)
    return out.ok ? writeOk(out.result, out.auditId) : writeFailure(out)
  })
}
