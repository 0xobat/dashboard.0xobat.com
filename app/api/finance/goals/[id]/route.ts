import { financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { GoalPatchBody } from '@/lib/finance/api-schemas'
import { updateGoal } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/** PATCH /api/finance/goals/{id} — write, RW key (update_goal). Fields left out keep their value. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return financeWrite(request, 'Update goal', GoalPatchBody, async (ctx) => {
    const out = await updateGoal(ctx.userId, id, ctx.body, ctx.actor)
    return out.ok ? writeOk(out.result, out.auditId) : writeFailure(out)
  })
}
