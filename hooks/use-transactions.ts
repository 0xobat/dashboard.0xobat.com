'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  getTransactions,
  updateTransactionCategory,
  bulkUpdateCategories,
  setTransactionExcluded,
  setTransactionTransfer,
  getUncategorizedCount,
} from '@/actions/finance'
import { TransactionFilters } from '@/types/finance'
import { splitSaved } from '@/lib/finance/selection'
import { invalidateTransactions } from './report-queries'

/** A refusal comes back as a value; thrown here so it is reported like any other failed save. */
async function saved(result: Promise<{ success: boolean; error?: string }>): Promise<void> {
  const r = await result
  if (!r.success) throw new Error(r.error)
}

// The messages below are set on the hooks rather than on each mutate() call:
// React Query drops a call's own callbacks when another call follows it.

/**
 * Query transactions with optional filters
 */
export function useTransactions(filters?: TransactionFilters) {
  return useQuery({
    queryKey: ['transactions', filters],
    queryFn: () => getTransactions(filters),
  })
}

/**
 * Get uncategorized transaction count
 */
export function useUncategorizedCount(month?: string) {
  return useQuery({
    queryKey: ['uncategorized-count', month],
    queryFn: () => getUncategorizedCount(month),
  })
}

/**
 * Update a single transaction's category
 */
export function useUpdateCategory() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      transactionId,
      categoryId,
    }: {
      transactionId: string
      categoryId: string | null
    }) => saved(updateTransactionCategory(transactionId, categoryId)),
    onSuccess: () => void invalidateTransactions(queryClient),
    onError: () => toast.error('Could not change the category. Try again.'),
  })
}

/**
 * Bulk update categories for multiple transactions
 */
export function useBulkUpdateCategories() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      transactionIds,
      categoryId,
    }: {
      transactionIds: string[]
      categoryId: string
    }) => bulkUpdateCategories(transactionIds, categoryId),
    onSuccess: () => void invalidateTransactions(queryClient),
    onError: () =>
      toast.error('Could not change the categories. Your selection is kept, so you can try again.'),
  })
}

/**
 * Exclude a transaction from every total, or include it again
 */
export function useSetExcluded() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ transactionId, excluded }: { transactionId: string; excluded: boolean }) =>
      saved(setTransactionExcluded(transactionId, excluded)),
    onSuccess: () => void invalidateTransactions(queryClient),
    onError: (_error, { excluded }) =>
      toast.error(
        excluded
          ? 'Could not exclude the transaction. Try again.'
          : 'Could not include the transaction. Try again.'
      ),
  })
}

/**
 * Exclude several transactions. Resolves with which were saved and which were
 * not, so the caller can keep the ones that failed selected.
 */
export function useBulkExclude() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (transactionIds: string[]) =>
      splitSaved(transactionIds, (id) => saved(setTransactionExcluded(id, true))),
    onSuccess: ({ done, failed }) => {
      if (done.length > 0) void invalidateTransactions(queryClient)
      if (failed.length > 0) {
        const total = done.length + failed.length
        toast.error(`Could not exclude ${failed.length} of ${total} transactions`, {
          description: 'They are still selected, so you can try again.',
        })
      }
    },
  })
}

/**
 * Mark a transaction as a transfer, or not. Marking files it under Transfer;
 * unmarking clears its category.
 */
export function useSetTransfer() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ transactionId, isTransfer }: { transactionId: string; isTransfer: boolean }) =>
      saved(setTransactionTransfer(transactionId, isTransfer)),
    onSuccess: () => void invalidateTransactions(queryClient),
    onError: () => toast.error('Could not change the transfer mark. Try again.'),
  })
}
