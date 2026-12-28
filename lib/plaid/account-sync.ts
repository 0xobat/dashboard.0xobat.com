/**
 * Which of an item's accounts Plaid's account list adds, brings back or drops.
 *
 * A Plaid account the app already knows, linked or not, is never "new": a
 * deselected or stale link that reappears is reactivated on its PlaidAccount
 * row, and no fresh Account is created for it. Creating one would make a
 * closed account show up again as a new active account. Nothing here touches
 * Account.isActive or Account.closedAt: closing an account is the owner's (or
 * the import's) decision, and a sync never reopens it.
 */
export function partitionPlaidAccounts<L extends { plaidAccountId: string; isActive: boolean }>(
  local: readonly L[],
  remoteIds: readonly string[]
): { newIds: string[]; reactivate: L[]; removed: L[] } {
  const known = new Set(local.map((a) => a.plaidAccountId))
  const remote = new Set(remoteIds)
  return {
    newIds: remoteIds.filter((id) => !known.has(id)),
    reactivate: local.filter((a) => !a.isActive && remote.has(a.plaidAccountId)),
    removed: local.filter((a) => a.isActive && !remote.has(a.plaidAccountId)),
  }
}
