import { financeRead } from '@/lib/finance/api-handler'
import { TransactionsQuery, queryOf } from '@/lib/finance/api-schemas'
import { decodeCursor, page, toApiTransaction, toTransactionFilters } from '@/lib/finance/api-shape'
import { listTransactions, loadBaseAmount } from '@/lib/finance/queries'

export const dynamic = 'force-dynamic'

const DEFAULT_LIMIT = 50

/**
 * GET /api/finance/transactions — read (list_transactions).
 *
 * Filters: month or from+to (inclusive days), accountId, categoryId, merchant
 * (contains), q (merchant, statement text or notes contain), minAmount and
 * maxAmount (signed, money out negative), needsReview, limit (max 200) and
 * cursor (`nextCursor` from the previous page). Newest first.
 *
 * Strict, so a typo'd param is an explicit 400 rather than a silently ignored
 * filter: an agent that asked for a narrowed list must never be handed a wider
 * one and told nothing.
 */
export async function GET(request: Request) {
  return financeRead(
    request,
    'List transactions',
    TransactionsQuery,
    queryOf(request),
    async (userId, q) => {
      const limit = q.limit ?? q.take ?? DEFAULT_LIMIT
      const [rows, toCad] = await Promise.all([
        listTransactions(userId, {
          ...toTransactionFilters(q),
          // The older screen-side names still work alongside needsReview.
          ...(q.uncategorizedOnly ? { uncategorizedOnly: true } : {}),
          ...(q.hiddenFilter ? { hiddenFilter: q.hiddenFilter } : {}),
          transferFilter: q.transferFilter,
          after: q.cursor ? (decodeCursor(q.cursor) ?? undefined) : undefined,
          take: limit + 1,
        }),
        loadBaseAmount(userId),
      ])
      const { rows: kept, nextCursor } = page(rows, limit)
      return {
        transactions: kept.map((t) => toApiTransaction(t, toCad)),
        count: kept.length,
        nextCursor,
      }
    }
  )
}
