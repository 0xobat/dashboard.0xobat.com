import { financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { CategoryPatchBody } from '@/lib/finance/api-schemas'
import { updateCategory } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/** PATCH /api/finance/categories/{id} — write, RW key (update_category). Archive has its own route. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return financeWrite(request, 'Update category', CategoryPatchBody, async (ctx) => {
    const out = await updateCategory(ctx.userId, id, ctx.body, ctx.actor)
    return out.ok ? writeOk(out.result, out.auditId) : writeFailure(out)
  })
}
