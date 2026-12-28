import { financeRead, financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { BudgetPutBody, BudgetQuery, queryOf } from '@/lib/finance/api-schemas'
import { loadBudgetMonth } from '@/lib/finance/budget-month'
import { setBudgetLine } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/** GET /api/finance/budget?month=YYYY-MM — read (get_budget). The Budget screen's month, with rollover. */
export async function GET(request: Request) {
  return financeRead(request, 'Budget', BudgetQuery, queryOf(request), (userId, q) =>
    loadBudgetMonth(userId, q.month)
  )
}

/**
 * PUT /api/finance/budget — write, RW key (set_budget).
 * `{ month, categoryId | groupId, amount }`. Null removes the line; 0 stores a zero budget.
 */
export async function PUT(request: Request) {
  return financeWrite(request, 'Set budget', BudgetPutBody, async (ctx) => {
    const out = await setBudgetLine(ctx.userId, ctx.body, ctx.actor)
    return out.ok ? writeOk(out.result, out.auditId) : writeFailure(out)
  })
}
