import { readTimeZone } from '@/lib/finance/user-settings'
import type { Transaction as PlaidTransaction } from 'plaid'

import { decrypt } from '@/lib/crypto'
import { prisma } from '@/lib/prisma'
import { itemStatusAfterSync, markItemIfReauthRequired } from '@/lib/plaid/item-status'
import { splitAddedForCategorising, type AddedRow } from '@/lib/plaid/match-added'
import {
  persistSyncResults,
  planDelta,
  type PlaidDelta,
  type SyncCounts,
} from '@/lib/plaid/persist'
import { getPlaidClient } from '@/lib/plaid/client'
import { bankUpdatedAt, dailyBalanceRows, writeBalances } from '@/lib/plaid/balances'
import { extractPlaidErrorCode, requiresReauth } from '@/lib/plaid/error-messages'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'
import { normalizeAmount } from '@/lib/plaid/normalize'
import { categorizeTransactionsForPlaid } from '@/lib/plaid/categories'
import { categoriseModifiedRows, type CategoryResult } from '@/lib/plaid/sync-category'

const MAX_SYNC_RETRIES = 3
const MUTATION_DURING_PAGINATION_ERROR = 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'

/** Plaid has pulled at least the recent weeks of the Item's history. */
const HISTORY_READY: ReadonlySet<string> = new Set([
  'INITIAL_UPDATE_COMPLETE',
  'HISTORICAL_UPDATE_COMPLETE',
])

export interface ItemSyncResult extends SyncCounts {
  balancesUpdated: number
  /** Plaid's code (or the message) when the transactions could not be synced; balances were still tried. */
  transactionsError: string | null
  /** The same for the balances; saved transactions are kept. */
  balanceError: string | null
}

/**
 * The one sync: new transactions, then balances, for one bank connection.
 * Every path runs this (the daily cron, Plaid's webhook, Sync, a reconnect,
 * the finance API), so a sync never updates one without the other.
 *
 * Balances come from /accounts/get, Plaid's saved balances, which it refreshes
 * about daily alongside transactions. Nothing in the app calls the live
 * /accounts/balance/get: it makes Plaid log in to the bank on the spot, and
 * for American Express and CIBC that login fails and Plaid then puts the
 * whole Item into ITEM_LOGIN_REQUIRED (20 Nov 2026: both dropped within a
 * minute of every Refresh balances, right after a successful reconnect).
 *
 * The halves are independent, and what each one saved is always returned:
 * a failure of either is reported in `transactionsError` or `balanceError`,
 * not thrown, so the other half's counts are never lost. Only a broken login
 * throws: it fails both halves and nothing was saved.
 */
export async function syncItem(plaidItemId: string): Promise<ItemSyncResult> {
  let transactions: SyncCounts = { added: 0, modified: 0, removed: 0 }
  let transactionsError: string | null = null
  try {
    transactions = await syncTransactions(plaidItemId)
  } catch (error) {
    // A broken login fails both halves; anything else (a save that timed out)
    // must not keep the balances stale, so they are still tried below.
    if (requiresReauth(extractPlaidErrorCode(error))) throw error
    console.error(`Transactions failed for PlaidItem ${plaidItemId}:`, plaidErrorForLog(error))
    transactionsError = errorText(error)
  }

  let balancesUpdated = 0
  let balanceError: string | null = null
  try {
    balancesUpdated = await refreshItemBalances(plaidItemId)
  } catch (error) {
    console.error(`Balances failed for PlaidItem ${plaidItemId}:`, plaidErrorForLog(error))
    await markItemIfReauthRequired(prisma, plaidItemId, error)
    balanceError = errorText(error)
  }

  if (!transactionsError && !balanceError) await restoreWorkingItem(plaidItemId)

  return { ...transactions, balancesUpdated, transactionsError, balanceError }
}

/** Puts an Item back to ACTIVE when a sync that just worked shows its status is out of date. */
async function restoreWorkingItem(plaidItemId: string): Promise<void> {
  try {
    const item = await prisma.plaidItem.findUnique({
      where: { id: plaidItemId },
      select: { status: true, errorCode: true },
    })
    const next = item && itemStatusAfterSync(item.status, item.errorCode)
    // Only over the status just read: a webhook may have set another meanwhile.
    if (next) await prisma.plaidItem.updateMany({ where: { id: plaidItemId, ...item }, data: next })
  } catch (error) {
    console.error(`Could not restore PlaidItem ${plaidItemId}:`, plaidErrorForLog(error))
  }
}

/** Plaid's own error code when there is one: the transport message is the same for every Plaid error. */
function errorText(error: unknown): string {
  return extractPlaidErrorCode(error) ?? (error instanceof Error ? error.message : String(error))
}

/**
 * Writes Plaid's saved balances for one Item, dated when the bank reported them
 * (bankUpdatedAt), then saves that day's balance of
 * every account they are linked to (the month close reads these; a failure
 * there is logged and does not fail the balances). Returns the
 * number of plaid_accounts rows written.
 */
async function refreshItemBalances(plaidItemId: string): Promise<number> {
  const item = await prisma.plaidItem.findUniqueOrThrow({
    where: { id: plaidItemId },
    select: { accessToken: true },
  })
  const access_token = decrypt(item.accessToken)
  const [balances, status] = await Promise.all([
    getPlaidClient().accountsGet({ access_token }),
    getPlaidClient().itemGet({ access_token }),
  ])
  const now = new Date()
  const asOf = bankUpdatedAt(status.data.status, now)
  const updated = await writeBalances(prisma, plaidItemId, balances.data.accounts, asOf)
  // The balances are written. A failed day row only leaves the close without
  // that day (it then asks for a sync), so it is logged, not reported as a
  // balance failure that could mark the connection for reconnecting.
  try {
    await saveDailyBalances(plaidItemId, now)
  } catch (error) {
    console.error(`Daily balances failed for PlaidItem ${plaidItemId}:`, plaidErrorForLog(error))
  }
  return updated
}

/**
 * Upserts the balance of each account linked to this Item for the day its
 * bank reported it, in its owner's time zone (dailyBalanceRows). An
 * account linked to Plaid accounts in other Items too is summed across all of
 * them, the same way the account's live balance is. The latest sync of the
 * day wins.
 */
async function saveDailyBalances(plaidItemId: string, capturedAt: Date): Promise<void> {
  const linked = await prisma.plaidAccount.findMany({
    where: { plaidItemId, isActive: true, accountId: { not: null } },
    select: { accountId: true },
  })
  const accountIds = [...new Set(linked.map((pa) => pa.accountId!))]
  if (accountIds.length === 0) return
  const plaidAccounts = await prisma.plaidAccount.findMany({
    where: { accountId: { in: accountIds }, isActive: true },
    select: {
      type: true,
      balanceCurrent: true,
      balanceLastUpdated: true,
      account: { select: { id: true, userId: true, type: true } },
    },
  })
  const owners = new Map<string, string>()
  const inputs = plaidAccounts.flatMap((pa) => {
    if (!pa.account) return []
    owners.set(pa.account.id, pa.account.userId)
    return [
      {
        accountId: pa.account.id,
        accountType: pa.account.type,
        plaidType: pa.type,
        current: pa.balanceCurrent == null ? null : Number(pa.balanceCurrent),
        asOf: pa.balanceLastUpdated,
      },
    ]
  })
  const zones = new Map<string, string>()
  for (const userId of new Set(owners.values())) zones.set(userId, await readTimeZone(userId))
  const rows = dailyBalanceRows(inputs, capturedAt, (id) => zones.get(owners.get(id)!)!)
  await prisma.$transaction(
    rows.map((row) => {
      const day = new Date(`${row.day}T00:00:00Z`)
      return prisma.accountBalanceDay.upsert({
        where: { accountId_day: { accountId: row.accountId, day } },
        create: {
          userId: owners.get(row.accountId)!,
          accountId: row.accountId,
          day,
          balance: row.balance,
          capturedAt,
        },
        update: { balance: row.balance, capturedAt },
      })
    })
  )
}

/**
 * The transactions half of `syncItem`; call that instead.
 *
 * Sync transactions for a PlaidItem using the /transactions/sync endpoint.
 *
 * Fetches all pages before persisting, and persists added/modified/removed in
 * a single Prisma transaction (90s timeout) to keep the cursor consistent with
 * the data. Starts over from the Item as it is now, at most 3 times, when
 * Plaid's data changed between pages (MUTATION_DURING_PAGINATION) or the Item
 * changed before the save (another sync of it, or a cursor reset).
 *
 * @throws PrismaClientUnknownRequestError if the persistence transaction
 *   exceeds the 90s timeout; propagates to the caller.
 */
async function syncTransactions(plaidItemId: string): Promise<SyncCounts> {
  for (let attempt = 0; attempt < MAX_SYNC_RETRIES; attempt++) {
    // 1. Look up the PlaidItem
    const item = await prisma.plaidItem.findUniqueOrThrow({
      where: { id: plaidItemId },
      include: {
        plaidAccounts: {
          include: {
            account: { select: { tracksCashflow: true, role: true, cutoverDate: true } },
          },
        },
      },
    })

    try {
      // 2. Fetch all pages, then persist them together
      const { delta, newCursor } = await fetchDelta(item)
      const result = await saveSync(delta, newCursor)
      if (result) return result
      console.log(`PlaidItem ${item.id} changed during sync; starting over`)
    } catch (error: unknown) {
      if (isPlaidMutationDuringPaginationError(error)) continue
      // A broken login is marked here, so every caller (cron, Sync now, the
      // webhook, a reconnect) shows the Item as needing reconnecting.
      await markItemIfReauthRequired(prisma, plaidItemId, error)
      throw error
    }
  }

  throw new Error(
    `Transaction sync failed after ${MAX_SYNC_RETRIES} retries due to concurrent changes`
  )
}

/** Every page Plaid has since the Item's cursor. */
async function fetchDelta(
  item: PlaidItemWithAccounts
): Promise<{ delta: PlaidDelta; newCursor: string }> {
  const accessToken = decrypt(item.accessToken)
  const delta: PlaidDelta = { item, added: [], modified: [], removed: [], historyReady: false }
  let cursor = item.syncCursor ?? undefined
  let hasMore = true

  while (hasMore) {
    const { data } = await getPlaidClient().transactionsSync({
      access_token: accessToken,
      cursor,
      count: 500,
      options: {
        include_personal_finance_category: true,
      },
    })

    delta.added.push(...data.added)
    delta.modified.push(...data.modified)
    delta.removed.push(...data.removed)
    delta.historyReady = HISTORY_READY.has(data.transactions_update_status)
    hasMore = data.has_more
    cursor = data.next_cursor
  }

  return { delta, newCursor: cursor! }
}

/**
 * Categorise what a sync brought, then save it with the cursor in a single
 * Prisma transaction (lib/plaid/persist.ts). Null when the Item changed since
 * it was read; nothing is saved then.
 */
async function saveSync(delta: PlaidDelta, newCursor: string): Promise<SyncCounts | null> {
  const { item } = delta
  // Both before the transaction: the categoriser reads rules and may call the
  // AI, which must not eat into its timeout. Only rows that can take a new
  // category are asked, so a bank connected again does not re-file its history.
  const { actions } = await planDelta(prisma, delta)
  const { fill, ruleOnly } = splitAddedForCategorising(actions)
  const answers = await Promise.all([
    tryCategorizePlaidTransactions(fill, item.userId, { ai: true }),
    tryCategorizePlaidTransactions(ruleOnly, item.userId, { ai: false }),
  ])
  const categories = new Map(answers.flat())
  const modifiedCategories = await categorizeModifiedBatch(delta.modified, item.userId)

  return prisma.$transaction(
    (tx) => persistSyncResults(tx, { ...delta, newCursor, categories, modifiedCategories }),
    { timeout: 90000 }
  )
}

/**
 * Categorise newly added transactions: rules, then Plaid's category, then the
 * AI unless `ai` is false (lib/plaid/categories.ts). Returns the answers by
 * Plaid transaction id. A failure is logged and new rows are saved
 * uncategorised, for the review queue.
 */
async function tryCategorizePlaidTransactions(
  transactions: AddedRow[],
  userId: string,
  options: { ai: boolean }
): Promise<(readonly [string, CategoryResult])[]> {
  if (transactions.length === 0) return []
  try {
    const results = await categorizeTransactionsForPlaid(
      transactions.map(({ txn: t, accountId }) => ({
        description: t.merchant_name || t.name,
        originalDescription: t.name,
        plaidCategory: t.personal_finance_category?.primary ?? undefined,
        amount: normalizeAmount(t.amount),
        accountId,
      })),
      userId,
      options
    )
    return transactions.map(({ txn }, i) => [txn.transaction_id, results[i]!] as const)
  } catch (error) {
    console.error('Categorising synced transactions failed:', plaidErrorForLog(error))
    return []
  }
}

/**
 * The categoriser's answers for a batch of modified transactions, by Plaid id.
 * Only rows a Plaid update may re-file are asked (splitModifiedForCategorising):
 * empty rows get the whole pipeline, rows holding a Plaid or AI guess get
 * rules and Plaid's mapping only. Two categoriser calls per sync, not one per
 * row. A failure is logged and the rows keep their categories.
 */
async function categorizeModifiedBatch(
  modified: PlaidTransaction[],
  userId: string
): Promise<Map<string, CategoryResult>> {
  if (modified.length === 0) return new Map()
  const onError = (error: unknown) =>
    console.error('Categorising modified transactions failed:', plaidErrorForLog(error))
  try {
    const stored = await prisma.transaction.findMany({
      where: { userId, plaidTransactionId: { in: modified.map((t) => t.transaction_id) } },
      select: { plaidTransactionId: true, accountId: true, categoryId: true, categorySource: true },
    })
    const byId = new Map(modified.map((t) => [t.transaction_id, t]))
    return await categoriseModifiedRows(
      stored,
      (id) => {
        const t = byId.get(id)
        if (!t) return undefined
        return {
          description: t.merchant_name || t.name,
          originalDescription: t.name,
          plaidCategory: t.personal_finance_category?.primary ?? undefined,
          amount: normalizeAmount(t.amount),
        }
      },
      (inputs, options) => categorizeTransactionsForPlaid(inputs, userId, options),
      onError
    )
  } catch (error) {
    onError(error)
    return new Map()
  }
}

/** Type representing a PlaidItem with its accounts, as a sync reads it. */
type PlaidItemWithAccounts = Awaited<
  ReturnType<
    typeof prisma.plaidItem.findUniqueOrThrow<{
      where: { id: string }
      include: {
        plaidAccounts: {
          include: {
            account: { select: { tracksCashflow: true; role: true; cutoverDate: true } }
          }
        }
      }
    }>
  >
>

/**
 * Type guard for Plaid's TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION error.
 */
function isPlaidMutationDuringPaginationError(error: unknown): boolean {
  if (
    error !== null &&
    typeof error === 'object' &&
    'response' in error &&
    error.response !== null &&
    typeof error.response === 'object' &&
    'data' in error.response &&
    error.response.data !== null &&
    typeof error.response.data === 'object' &&
    'error_code' in error.response.data
  ) {
    return (
      (error.response.data as { error_code: string }).error_code ===
      MUTATION_DURING_PAGINATION_ERROR
    )
  }
  return false
}
