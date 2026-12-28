'use server'

import { prisma, serialize } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { getCurrentUserId } from './auth'
import { getPlaidClient } from '@/lib/plaid/client'
import { decrypt } from '@/lib/crypto'
import { syncItem } from '@/lib/plaid/sync'
import { syncUserItems } from '@/lib/plaid/sync-user'
import { partitionPlaidAccounts } from '@/lib/plaid/account-sync'
import { recordAudit } from '@/lib/finance/audit'
import { accountChoices, linkMoreAccounts, resetSyncCursor } from '@/lib/plaid/link-accounts'
import { revokeItem } from '@/lib/plaid/revoke'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

// ============================================================================
// QUERIES
// ============================================================================

/**
 * Get all connected Plaid items for the current user,
 * including their accounts with Account mapping.
 */
export async function getPlaidItems() {
  const userId = await getCurrentUserId()

  const items = await prisma.plaidItem.findMany({
    where: { userId },
    select: {
      id: true,
      plaidItemId: true,
      institutionId: true,
      institutionName: true,
      status: true,
      errorCode: true,
      lastSyncedAt: true,
      createdAt: true,
      updatedAt: true,
      // accessToken and syncCursor intentionally excluded — never send to client
      plaidAccounts: {
        include: {
          account: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  })

  return serialize(items)
}

// ============================================================================
// MUTATIONS
// ============================================================================

/**
 * Disconnect a Plaid item: remove from Plaid, delete PlaidItem + PlaidAccounts.
 * Keeps CashflowAccounts and transactions — only removes the Plaid connection.
 * Returns success false, with nothing changed, when Plaid could not remove it.
 */
export async function disconnectPlaidItem(id: string) {
  const userId = await getCurrentUserId()

  // Verify ownership
  const item = await prisma.plaidItem.findFirst({
    where: { id, userId },
    include: { plaidAccounts: { select: { name: true, mask: true, accountId: true } } },
  })

  if (!item) {
    throw new Error('Plaid item not found or not owned by user')
  }

  // Keep the connection when Plaid may still have it: its token is needed to try again.
  if (!(await revokeItem(item.accessToken))) return { success: false }

  // Delete PlaidItem (cascade deletes PlaidAccounts)
  await prisma.$transaction(async (tx) => {
    await tx.plaidItem.delete({ where: { id } })
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool: 'disconnect_bank',
      entityType: 'plaid_item',
      entityId: id,
      // Never the token: the audit log is not a place for secrets.
      before: {
        institution: item.institutionName,
        status: item.status,
        accounts: item.plaidAccounts,
      },
    })
  })

  revalidatePath('/finance')
  revalidatePath('/settings')

  return { success: true }
}

/**
 * Mark a Plaid item as re-authenticated after Link update mode completes.
 * Called after the user successfully re-authenticates via Plaid Link update mode.
 * The access_token stays the same — no new item is created.
 */
export async function reauthorizePlaidItem(id: string) {
  const userId = await getCurrentUserId()

  const item = await prisma.plaidItem.findFirst({
    where: { id, userId },
  })

  if (!item) {
    throw new Error('Plaid item not found or not owned by user')
  }

  // Reset status to ACTIVE and clear error
  const healthy = { status: 'ACTIVE', errorCode: null }
  await prisma.$transaction(async (tx) => {
    await tx.plaidItem.update({ where: { id }, data: healthy })
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool: 'reconnect_bank',
      entityType: 'plaid_item',
      entityId: id,
      before: { status: item.status, errorCode: item.errorCode },
      after: healthy,
    })
  })

  // Trigger a sync to catch up on missed transactions. If Plaid still says the
  // login is broken, the sync marks the Item REAUTH_REQUIRED again
  // (lib/plaid/item-status.ts) and the caller is told it still needs reconnecting.
  try {
    await syncItem(id)
  } catch (error) {
    console.error('Post-reauth sync failed (will retry via webhook):', plaidErrorForLog(error))
  }
  // Either half of the sync can mark the Item again (a balances failure does not throw).
  const after = await prisma.plaidItem.findUnique({ where: { id }, select: { status: true } })
  const stillNeedsReconnect = after?.status === 'REAUTH_REQUIRED'

  revalidatePath('/finance')
  revalidatePath('/settings')

  return { success: true, stillNeedsReconnect }
}

/**
 * Bring a Plaid item's accounts in line with what the user shares after Link
 * update mode: links that are back are switched on, dropped ones off (their
 * Account and transactions stay). Accounts the app does not know are never
 * created here: Plaid also lists the ones left unticked at connection, so they
 * are returned for the user to pick from (linkPlaidAccounts).
 */
export async function syncPlaidAccounts(plaidItemId: string) {
  const userId = await getCurrentUserId()

  const item = await prisma.plaidItem.findFirst({
    where: { id: plaidItemId, userId },
    include: { plaidAccounts: true },
  })

  if (!item) {
    throw new Error('Plaid item not found or not owned by user')
  }

  const accessToken = decrypt(item.accessToken)
  const accountsResponse = await getPlaidClient().accountsGet({ access_token: accessToken })
  const plaidAccounts = accountsResponse.data.accounts

  // Unknown, returning and dropped accounts (lib/plaid/account-sync.ts).
  const {
    newIds,
    reactivate,
    removed: removedAccounts,
  } = partitionPlaidAccounts(
    item.plaidAccounts,
    plaidAccounts.map((a) => a.account_id)
  )

  await prisma.$transaction(async (tx) => {
    // The link only: the Account's own isActive and closedAt stay as they are.
    if (reactivate.length > 0) {
      await tx.plaidAccount.updateMany({
        where: { id: { in: reactivate.map((a) => a.id) } },
        data: { isActive: true },
      })
      // Fetch what happened on them while they were off.
      await resetSyncCursor(tx, item.id)
    }
    if (removedAccounts.length > 0) {
      await tx.plaidAccount.updateMany({
        where: { id: { in: removedAccounts.map((a) => a.id) } },
        data: { isActive: false },
      })
    }
    if (reactivate.length > 0 || removedAccounts.length > 0) {
      await recordAudit(tx, {
        userId,
        actor: 'web',
        tool: 'update_bank_accounts',
        entityType: 'plaid_item',
        entityId: item.id,
        after: {
          turnedOn: reactivate.map((a) => a.id),
          turnedOff: removedAccounts.map((a) => a.id),
        },
      })
    }
  })
  if (reactivate.length > 0) await syncAfterLinking(item.id)

  const newIdSet = new Set(newIds)
  const existing = await prisma.account.findMany({
    where: { userId, isActive: true },
    include: { plaidAccounts: { select: { id: true } } },
  })
  const { accounts: available, eligibleAccounts } = accountChoices(
    plaidAccounts.filter((a) => newIdSet.has(a.account_id)),
    existing,
    item.institutionName
  )

  revalidatePath('/finance')
  revalidatePath('/settings')

  return {
    added: reactivate.length,
    removed: removedAccounts.length,
    institution: item.institutionName ?? 'your bank',
    available,
    eligibleAccounts,
  }
}

/**
 * Link accounts the user picked from syncPlaidAccounts' `available` list, each
 * to the existing account in `mappings` or to a new one, then sync so their
 * history arrives.
 */
export async function linkPlaidAccounts(
  plaidItemId: string,
  selectedIds: string[],
  mappings: Record<string, string> = {}
) {
  const userId = await getCurrentUserId()

  const item = await prisma.plaidItem.findFirst({
    where: { id: plaidItemId, userId },
    include: { plaidAccounts: { select: { plaidAccountId: true } } },
  })

  if (!item) {
    throw new Error('Plaid item not found or not owned by user')
  }

  const { data } = await getPlaidClient().accountsGet({ access_token: decrypt(item.accessToken) })
  const selected = new Set(selectedIds)
  const known = new Set(item.plaidAccounts.map((a) => a.plaidAccountId))
  const linked = await linkMoreAccounts(prisma, {
    itemId: item.id,
    userId,
    institution: item.institutionName,
    accounts: data.accounts.filter((a) => selected.has(a.account_id) && !known.has(a.account_id)),
    mappings,
  })
  if (linked.length > 0) await syncAfterLinking(item.id)

  revalidatePath('/finance')
  revalidatePath('/settings')

  return { added: linked.length }
}

/** The links are saved, so a failed sync is logged: the next one catches up. */
async function syncAfterLinking(plaidItemId: string) {
  try {
    await syncItem(plaidItemId)
  } catch (error) {
    console.error('Sync after linking accounts failed:', plaidErrorForLog(error))
  }
}

/**
 * Sync a specific Plaid item, or all active items: transactions and balances
 * together (lib/plaid/sync.ts, `syncItem`).
 *
 * Single-item sync: errors propagate (caller surfaces them).
 * All-items sync: per-item errors are caught and reported via `failedItems`
 * so the caller can show "2 of 3 banks synced — 1 failed" rather than
 * silently dropping failures.
 */
export async function syncPlaidTransactions(plaidItemId?: string) {
  const userId = await getCurrentUserId()

  if (!plaidItemId) {
    // Sync all active items for the user: lib/plaid/sync-user.ts, shared with
    // the finance API's trigger_sync.
    const summary = await syncUserItems(userId)
    revalidatePath('/finance')
    revalidatePath('/settings')
    return summary
  }

  // Verify ownership
  const item = await prisma.plaidItem.findFirst({
    where: { id: plaidItemId, userId },
  })
  if (!item) {
    throw new Error('Plaid item not found or not owned by user')
  }

  const result = await syncItem(plaidItemId)
  if (result.transactionsError) throw new Error(`Sync failed: ${result.transactionsError}`)

  revalidatePath('/finance')
  revalidatePath('/settings')

  return serialize({
    itemsSynced: 1,
    itemsFailed: 0,
    failedItems: [] as { id: string; institutionName: string | null }[],
    totalAdded: result.added,
    totalModified: result.modified,
    totalRemoved: result.removed,
  })
}
