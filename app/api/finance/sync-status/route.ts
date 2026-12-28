import { financeRead } from '@/lib/finance/api-handler'
import { NoQuery, queryOf } from '@/lib/finance/api-schemas'
import { loadSyncStatus } from '@/lib/finance/sync-status'

export const dynamic = 'force-dynamic'

/**
 * GET /api/finance/sync-status — read (get_sync_status). Per Plaid item and
 * account: last synced, status, stale flag and whether it needs reconnecting.
 */
export async function GET(request: Request) {
  return financeRead(request, 'Sync status', NoQuery, queryOf(request), (userId) =>
    loadSyncStatus(userId)
  )
}
