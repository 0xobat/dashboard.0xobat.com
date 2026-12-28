import { financeWrite, writeFailure, writeOk } from '@/lib/finance/api-handler'
import { TransactionPatchBody } from '@/lib/finance/api-schemas'
import { updateTransaction } from '@/lib/finance/mutations'

export const dynamic = 'force-dynamic'

/**
 * PATCH /api/finance/transactions/{id} — write, RW key (update_transaction).
 * categoryId (null clears it; a set category is marked USER so rules keep it),
 * merchantName, notes, excluded.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return financeWrite(
    request,
    'Update transaction',
    TransactionPatchBody,
    async ({ userId, actor, body }) => {
      const out = await updateTransaction(userId, id, body, actor)
      return out.ok ? writeOk(out.result, out.auditId) : writeFailure(out)
    }
  )
}
