import { financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { EmptyBody } from '@/lib/finance/api-schemas'
import { archiveCategory } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/**
 * POST /api/finance/categories/{id}/archive — write, RW key (archive_category).
 * Hides the category; its transactions and rules stay. Nothing is deleted.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return financeWrite(request, 'Archive category', EmptyBody, async (ctx) => {
    const out = await archiveCategory(ctx.userId, id, ctx.actor)
    return out.ok ? writeOk(out.result, out.auditId) : writeFailure(out)
  })
}
