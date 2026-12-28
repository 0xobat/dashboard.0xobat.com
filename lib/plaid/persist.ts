import type { AccountRole, Prisma } from '@prisma/client'
import type { RemovedTransaction, Transaction as PlaidTransaction } from 'plaid'

import { coveredByImport } from './cutover'
import { keepsPlaidTransactions } from './ledger'
import {
  LOOKBACK_DAYS,
  plaidDescription,
  planAdded,
  type AddedAction,
  type AddedRow,
} from './match-added'
import { normalizeAmount } from './normalize'
import { categoryUpdateForModified, type CategoryResult } from './sync-category'
import { saveSyncCursor } from './sync-cursor'

/** The Item and its account links, as the sync read them before asking Plaid. */
export interface SyncedItem {
  id: string
  userId: string
  updatedAt: Date
  syncCursor: string | null
  plaidAccounts: {
    plaidAccountId: string
    accountId: string | null
    isActive: boolean
    account: { tracksCashflow: boolean; role: AccountRole; cutoverDate: Date | null } | null
  }[]
}

export interface SyncCounts {
  added: number
  modified: number
  removed: number
}

/** What Plaid sent since the Item's cursor. */
export interface PlaidDelta {
  item: SyncedItem
  added: PlaidTransaction[]
  modified: PlaidTransaction[]
  removed: RemovedTransaction[]
  /** Plaid has finished the Item's first pull, so a full history is complete for recent days. */
  historyReady: boolean
}

export interface SyncChanges extends PlaidDelta {
  newCursor: string
  /** The categoriser's answers by Plaid transaction id. */
  categories: ReadonlyMap<string, CategoryResult>
  modifiedCategories: ReadonlyMap<string, CategoryResult>
}

type Db = Pick<Prisma.TransactionClient, 'transaction' | 'plaidAccount'>
type Tx = Db & Pick<Prisma.TransactionClient, 'plaidItem'>

/** Postgres takes at most 32,767 parameters a statement; a row uses about a dozen. */
const CREATE_CHUNK = 1000
const ID_CHUNK = 10_000

function chunks<T>(rows: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size))
  return out
}

/** The added transactions this ledger keeps, less any whose Plaid id is already stored. */
async function newLedgerRows(db: Db, delta: PlaidDelta): Promise<AddedRow[]> {
  const accountMap = new Map(delta.item.plaidAccounts.map((a) => [a.plaidAccountId, a]))
  const byId = new Map<string, AddedRow>()
  for (const txn of delta.added) {
    const link = accountMap.get(txn.account_id)
    // Skip transactions for accounts without an accountId or with no ledger here
    // (keepsPlaidTransactions: cash flow accounts, and savings or investment roles).
    if (!link?.accountId || !link.account || !keepsPlaidTransactions(link.account)) continue
    // Days on or before the account's cutover belong to the imported ledger.
    if (coveredByImport(txn.date, link.account.cutoverDate)) continue
    byId.set(txn.transaction_id, {
      txn,
      accountId: link.accountId,
      cutoverDate: link.account.cutoverDate,
    })
  }
  // A cursor reset re-delivers rows already stored: keep the stored one
  // (plaidTransactionId is unique, so a second create would abort the sync).
  for (const ids of chunks([...byId.keys()], ID_CHUNK)) {
    const stored = await db.transaction.findMany({
      where: { plaidTransactionId: { in: ids } },
      select: { plaidTransactionId: true },
    })
    for (const r of stored) byId.delete(r.plaidTransactionId!)
  }
  return [...byId.values()]
}

/**
 * What to do with the added transactions (match-added.ts), and the ids of
 * pending rows to delete because a full history no longer lists them.
 *
 * A sync without a cursor (a new connection, or a reset) gets the current
 * history and no removals, so a pending row that posted or dropped before it
 * would otherwise stay for good. Rows of an account another bank connection
 * also feeds are left alone: this history does not speak for them.
 */
export async function planDelta(
  db: Db,
  delta: PlaidDelta
): Promise<{ actions: AddedAction[]; stalePending: string[] }> {
  const { item } = delta
  const fullHistory = !item.syncCursor && delta.historyReady
  const added = await newLedgerRows(db, delta)
  if (added.length === 0 && !fullHistory) return { actions: [], stalePending: [] }

  const cleared = new Set<string>()
  if (fullHistory) {
    for (const a of item.plaidAccounts) if (a.isActive && a.accountId) cleared.add(a.accountId)
    const shared = await db.plaidAccount.findMany({
      where: { accountId: { in: [...cleared] }, isActive: true, plaidItemId: { not: item.id } },
      select: { accountId: true },
    })
    for (const s of shared) cleared.delete(s.accountId!)
  }

  const accountIds = [...new Set([...added.map((a) => a.accountId), ...cleared])]
  const days = added.map((a) => a.txn.date.slice(0, 10)).sort()
  const pendingIds = added.flatMap((a) => a.txn.pending_transaction_id ?? [])
  const stored = await db.transaction.findMany({
    where: {
      userId: item.userId,
      OR: [
        { accountId: { in: accountIds }, isPending: true },
        ...(days.length > 0
          ? [
              {
                accountId: { in: accountIds },
                date: {
                  gte: new Date(Date.parse(`${days[0]}T00:00:00Z`) - LOOKBACK_DAYS * 86_400_000),
                  lte: new Date(`${days[days.length - 1]}T00:00:00Z`),
                },
              },
            ]
          : []),
        ...chunks(pendingIds, ID_CHUNK).map((ids) => ({ plaidTransactionId: { in: ids } })),
      ],
    },
    select: {
      id: true,
      accountId: true,
      plaidTransactionId: true,
      date: true,
      amount: true,
      description: true,
      originalDescription: true,
      descriptionEdited: true,
      isPending: true,
      importBatchId: true,
      source: true,
      categoryId: true,
      categorySource: true,
      isTransfer: true,
    },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  })

  const listed = new Set(delta.added.map((t) => t.transaction_id))
  const removed = new Set(delta.removed.map((t) => t.transaction_id))
  const missing = (r: { accountId: string; plaidTransactionId: string | null }) =>
    cleared.has(r.accountId) && (r.plaidTransactionId === null || !listed.has(r.plaidTransactionId))

  const actions = planAdded(
    added,
    stored,
    (r) => r.plaidTransactionId === null || removed.has(r.plaidTransactionId) || missing(r)
  )
  const kept = new Set(actions.flatMap((a) => (a.kind === 'create' ? [] : [a.row.id])))
  const stalePending = stored
    .filter((r) => r.isPending && r.importBatchId === null && missing(r) && !kept.has(r.id))
    .map((r) => r.id)
  return { actions, stalePending }
}

/**
 * Saves one sync's changes and its cursor. Runs inside the caller's database
 * transaction. Returns null, with nothing written, when the Item changed since
 * it was read (saveSyncCursor): the caller reads it again and starts over.
 * Pinned by tests/unit/plaid-persist.spec.ts.
 */
export async function persistSyncResults(tx: Tx, input: SyncChanges): Promise<SyncCounts | null> {
  const { item, modified, removed, newCursor } = input
  // First, so it also locks the Item: another sync of it waits here, then
  // finds the Item changed.
  if (!(await saveSyncCursor(tx, item, newCursor))) return null

  const accountMap = new Map(item.plaidAccounts.map((a) => [a.plaidAccountId, a]))
  let addedCount = 0
  let modifiedCount = 0
  let removedCount = 0

  // --- Process added transactions ---
  // Planned again on the ledger as it is now; the plan made for the
  // categoriser may be seconds old.
  const { actions, stalePending } = await planDelta(tx, input)
  const creates: Prisma.TransactionCreateManyInput[] = []
  for (const action of actions) {
    const { txn, accountId } = action.added
    const category = input.categories.get(txn.transaction_id)
    if (action.kind === 'create') {
      creates.push({
        userId: item.userId,
        accountId,
        date: new Date(txn.date),
        description: plaidDescription(txn),
        originalDescription: txn.name,
        amount: normalizeAmount(txn.amount),
        isPending: txn.pending,
        plaidTransactionId: txn.transaction_id,
        categoryId: category?.categoryId ?? null,
        isTransfer: category?.isTransfer ?? false,
        categorySource: category?.categorySource ?? null,
      })
    } else if (action.kind === 'link') {
      await tx.transaction.update({
        where: { id: action.row.id },
        data: { plaidTransactionId: txn.transaction_id, isPending: txn.pending },
      })
      addedCount++
    } else {
      // The row stays, so its notes, exclusion and hand-set category do too.
      await tx.transaction.update({
        where: { id: action.row.id },
        data: {
          plaidTransactionId: txn.transaction_id,
          originalDescription: txn.name,
          ...postedFields(txn, action.row),
          ...categoryUpdateForModified(action.row, category),
        },
      })
      modifiedCount++
    }
  }
  for (const data of chunks(creates, CREATE_CHUNK)) {
    addedCount += (await tx.transaction.createMany({ data })).count
  }

  // --- Process modified transactions ---
  const existingById = new Map<string, Prisma.TransactionGetPayload<object>>()
  for (const ids of chunks(
    modified.map((t) => t.transaction_id),
    ID_CHUNK
  )) {
    const rows = await tx.transaction.findMany({
      where: { plaidTransactionId: { in: ids }, userId: item.userId },
    })
    for (const r of rows) existingById.set(r.plaidTransactionId!, r)
  }
  for (const plaidTxn of modified) {
    const existing = existingById.get(plaidTxn.transaction_id)
    if (!existing) {
      // Modified transaction not found locally -- may have been filtered
      // on initial sync. Skip it.
      continue
    }

    // A live Plaid row moved onto or before the cutover now duplicates an
    // imported day, so it goes; an imported row Plaid was linked to stays.
    const cutoverDate = accountMap.get(plaidTxn.account_id)?.account?.cutoverDate
    if (coveredByImport(plaidTxn.date, cutoverDate)) {
      if (existing.importBatchId === null) {
        const deleted = await tx.transaction.deleteMany({
          where: { id: existing.id, userId: item.userId, importBatchId: null },
        })
        removedCount += deleted.count
      }
      continue
    }

    await tx.transaction.updateMany({
      where: { id: existing.id, userId: item.userId },
      data: {
        ...postedFields(plaidTxn, existing),
        // Hand-set, legacy unmarked and rule-filed categories are kept;
        // an empty row is filed, and a Plaid or AI guess yields to a rule.
        ...categoryUpdateForModified(
          existing,
          input.modifiedCategories.get(plaidTxn.transaction_id)
        ),
      },
    })
    modifiedCount++
  }

  // --- Process removed transactions ---
  // A pending row that posted above already carries its posted id. An imported
  // row Plaid was linked to is the import's: it only loses the link.
  for (const ids of chunks(
    removed.map((t) => t.transaction_id),
    ID_CHUNK
  )) {
    const where = { plaidTransactionId: { in: ids }, userId: item.userId }
    await tx.transaction.updateMany({
      where: { ...where, importBatchId: { not: null } },
      data: { plaidTransactionId: null },
    })
    const deleted = await tx.transaction.deleteMany({ where: { ...where, importBatchId: null } })
    removedCount += deleted.count
  }
  if (stalePending.length > 0) {
    const deleted = await tx.transaction.deleteMany({
      where: { id: { in: stalePending }, userId: item.userId },
    })
    removedCount += deleted.count
  }

  return { added: addedCount, modified: modifiedCount, removed: removedCount }
}

/** The fields Plaid's version of a stored row sets. A name edited by hand is kept. */
function postedFields(txn: PlaidTransaction, row: { descriptionEdited: boolean }) {
  return {
    date: new Date(txn.date),
    amount: normalizeAmount(txn.amount),
    isPending: txn.pending,
    ...(row.descriptionEdited ? {} : { description: plaidDescription(txn) }),
  }
}
