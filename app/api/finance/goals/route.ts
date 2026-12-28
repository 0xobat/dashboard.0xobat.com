import { financeRead, financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { GoalCreateBody, GoalsQuery, queryOf } from '@/lib/finance/api-schemas'
import { listGoalViews } from '@/lib/finance/goals'
import { createGoal } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/goals — read (list_goals). The Goals screen's list: current
 * value, progress and pace needed. `archived=true` lists archived goals.
 */
export async function GET(request: Request) {
  return financeRead(request, 'Goals', GoalsQuery, queryOf(request), async (userId, q) => {
    const goals = await listGoalViews(userId, { archived: q.archived })
    return { goals, count: goals.length }
  })
}

/** POST /api/finance/goals — write, RW key (create_goal). */
export async function POST(request: Request) {
  return financeWrite(request, 'Create goal', GoalCreateBody, async (ctx) => {
    const out = await createGoal(
      ctx.userId,
      {
        title: ctx.body.title,
        kind: ctx.body.kind,
        targetValue: ctx.body.targetValue ?? null,
        targetDate: ctx.body.targetDate ?? null,
        accountIds: ctx.body.accountIds ?? [],
        revenuePeriod: ctx.body.revenuePeriod,
        categoryId: ctx.body.categoryId ?? null,
      },
      ctx.actor
    )
    return out.ok ? writeOk(out.result, out.auditId, 201) : writeFailure(out)
  })
}
