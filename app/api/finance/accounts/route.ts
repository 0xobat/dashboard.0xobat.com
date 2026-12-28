import { financeRead } from '@/lib/finance/api-handler'
import { NoQuery, queryOf } from '@/lib/finance/api-schemas'
import { listApiAccounts } from '@/lib/finance/accounts'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/accounts — read (list_accounts). Active accounts with the
 * Accounts screen's balance (native and CAD), type, role, institution, last
 * synced and connection status.
 */
export async function GET(request: Request) {
  return financeRead(request, 'Accounts', NoQuery, queryOf(request), async (userId) => {
    const accounts = await listApiAccounts(userId)
    return { accounts, count: accounts.length }
  })
}
