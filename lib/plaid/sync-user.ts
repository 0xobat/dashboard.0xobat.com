import { prisma, serialize } from '@/lib/prisma'
import { syncItem, type ItemSyncResult } from '@/lib/plaid/sync'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

/**
 * Sync every ACTIVE Plaid item of one user, transactions and balances
 * together (`syncItem`): what Sync runs on Accounts, Settings and Reports,
 * and the finance API's trigger_sync. Session-free.
 *
 * Per-item errors are caught and reported via `failedItems`, so the caller can
 * show "2 of 3 banks synced — 1 failed" rather than silently dropping failures.
 */
export async function syncUserItems(userId: string) {
  const results: ItemSyncResult[] = []
  const failedItems: { id: string; institutionName: string | null }[] = []

  const items = await prisma.plaidItem.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { id: true, institutionName: true },
  })

  for (const item of items) {
    try {
      const result = await syncItem(item.id)
      // What it saved always counts in the totals; a half that failed makes
      // the bank a failure, not a synced one.
      results.push(result)
      if (result.transactionsError || result.balanceError) {
        failedItems.push({ id: item.id, institutionName: item.institutionName })
      }
    } catch (error) {
      console.error(`Failed to sync PlaidItem ${item.id}:`, plaidErrorForLog(error))
      failedItems.push({ id: item.id, institutionName: item.institutionName })
    }
  }

  return serialize({
    itemsSynced: results.filter((r) => !r.transactionsError && !r.balanceError).length,
    itemsFailed: failedItems.length,
    failedItems,
    totalAdded: results.reduce((sum, r) => sum + r.added, 0),
    totalModified: results.reduce((sum, r) => sum + r.modified, 0),
    totalRemoved: results.reduce((sum, r) => sum + r.removed, 0),
    balancesUpdated: results.reduce((sum, r) => sum + r.balancesUpdated, 0),
  })
}
