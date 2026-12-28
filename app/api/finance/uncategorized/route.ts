import { financeRead } from '@/lib/finance/api-handler'
import { UncategorizedQuery, queryOf } from '@/lib/finance/api-schemas'
import { toApiTransaction } from '@/lib/finance/api-shape'
import { listUncategorizedTransactions, loadBaseAmount } from '@/lib/finance/queries'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/uncategorized — read (list_review_queue).
 *
 * `count` is the full backlog size even when `take` truncates `transactions`, so
 * a capped response is still honest about how much is left.
 */
export async function GET(request: Request) {
  return financeRead(
    request,
    'Uncategorized transactions',
    UncategorizedQuery,
    queryOf(request),
    async (userId, q) => {
      const [{ count, transactions }, toCad] = await Promise.all([
        listUncategorizedTransactions(userId, q),
        loadBaseAmount(userId),
      ])
      return { count, transactions: transactions.map((t) => toApiTransaction(t, toCad)) }
    }
  )
}
