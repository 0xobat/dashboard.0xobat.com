'use server'

import { revalidatePath } from 'next/cache'
import { TransactionFilters } from '@/types/finance'
import { getCurrentUserId } from './auth'
import { listTransactions } from '@/lib/finance/queries'
import { filterWindow, loadAllowanceCategoryIds } from '@/lib/finance/budget-month'
import {
  applyBulkRecategorize,
  planBulkRecategorize,
  recategorizeTransaction,
  setTransactionTransfer as setTransferFor,
  updateTransaction,
} from '@/lib/finance/mutations'

/**
 * Get transactions with optional filters
 */
export async function getTransactions(filters?: TransactionFilters) {
  const userId = await getCurrentUserId()
  if (filters?.section) {
    // The Home weekly allowance links here: the rows its spent figure sums.
    const categoryIds = await loadAllowanceCategoryIds(userId, filterWindow(filters))
    return listTransactions(userId, { ...filters, categoryIds, transferFilter: 'exclude' })
  }
  return listTransactions(userId, filters)
}

/**
 * Update a single transaction's category.
 *
 * Delegates to lib/finance/mutations.ts recategorizeTransaction, which owns the
 * two-way isTransfer binding — the same code path the finance API uses.
 */
export async function updateTransactionCategory(transactionId: string, categoryId: string | null) {
  const userId = await getCurrentUserId()

  // The result is a union — discarding it would report success on a rejected
  // write. The UI dropdown only offers ids the user owns, so this should be
  // unreachable from the browser; it is checked because "should be unreachable"
  // is not the same as "is".
  const result = await recategorizeTransaction(userId, transactionId, categoryId, 'web')
  if (!result.success) {
    return { success: false as const, error: result.error }
  }

  revalidatePath('/finance/transactions')
  return { success: true as const }
}

/**
 * Bulk update categories for multiple transactions.
 *
 * Same Transfer-binding semantics as updateTransactionCategory: when the
 * target categoryId is the user's Transfer category, every selected row
 * gets isTransfer=true; for any other category, isTransfer=false. Keeps
 * the bulk path consistent with the single-row path so users can't end
 * up with one row's flags out of sync with another.
 */
export async function bulkUpdateCategories(transactionIds: string[], categoryId: string) {
  const userId = await getCurrentUserId()

  // The finance API's bulk_recategorize path, without its dry-run gate: the
  // screen's selection is the user's own, row by row.
  const planned = await planBulkRecategorize(userId, { ids: transactionIds }, categoryId)
  if (!planned.ok) throw new Error(planned.error)
  await applyBulkRecategorize(userId, planned.plan, 'web', 'bulk_update_categories')

  revalidatePath('/finance/transactions')
  return { success: true, count: transactionIds.length }
}

/**
 * Exclude a transaction from every total, or include it again. The row stays:
 * nothing in the app deletes a transaction. The value is given, not flipped, so
 * a repeat from a stale screen cannot undo the first.
 */
export async function setTransactionExcluded(transactionId: string, excluded: boolean) {
  const userId = await getCurrentUserId()
  if (typeof excluded !== 'boolean') throw new Error('Say whether to exclude the transaction')
  const result = await updateTransaction(userId, transactionId, { excluded }, 'web')
  if (!result.ok) return { success: false as const, error: result.error }

  revalidatePath('/finance/transactions')
  return { success: true as const }
}

/**
 * Mark a transaction as a transfer, or not, by value. The Transfer-category
 * binding lives in lib/finance/mutations.ts setTransactionTransfer.
 */
export async function setTransactionTransfer(transactionId: string, isTransfer: boolean) {
  const userId = await getCurrentUserId()
  if (typeof isTransfer !== 'boolean') throw new Error('Say whether this is a transfer')
  const result = await setTransferFor(userId, transactionId, isTransfer, 'web')
  if (!result.ok) return { success: false as const, error: result.error }

  revalidatePath('/finance/transactions')
  return { success: true as const }
}
