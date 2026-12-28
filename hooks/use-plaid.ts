'use client'

import { useCallback } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
// Sonner v2's `toast.promise()` extended success/error result uses `message`
// (mapped to `title` internally — see PromiseIExtendedResult in sonner's types
// and `addToast({ title: message, ...rest })` in its runtime).
import { toast } from 'sonner'
import { invalidateLedger } from './report-queries'
import {
  getPlaidItems,
  syncPlaidTransactions,
  disconnectPlaidItem,
  reauthorizePlaidItem,
} from '@/actions/finance'
import { PLAID_CONNECT_QUERY_KEYS } from '@/lib/plaid/connect-queries'

interface SyncResult {
  itemsSynced: number
  itemsFailed: number
  failedItems: { id: string; institutionName: string | null }[]
  totalAdded: number
  totalModified: number
  totalRemoved: number
}

function describeSyncResult(result: SyncResult) {
  const { totalAdded, totalModified, totalRemoved, itemsSynced, itemsFailed } = result
  const counts: string[] = []
  if (totalAdded) counts.push(`${totalAdded} added`)
  if (totalModified) counts.push(`${totalModified} modified`)
  if (totalRemoved) counts.push(`${totalRemoved} removed`)
  const changeSummary =
    counts.length > 0
      ? counts.join(' • ')
      : `${itemsSynced} institution${itemsSynced === 1 ? '' : 's'} • no changes`

  if (itemsFailed === 0) return changeSummary
  const total = itemsSynced + itemsFailed
  const prefix = `${itemsSynced} of ${total} synced • ${itemsFailed} failed`
  // When every item failed, skip the "0 institutions • no changes" tail —
  // it's redundant noise alongside the failure count.
  return itemsSynced > 0 ? `${prefix} — ${changeSummary}` : prefix
}

function syncToastTitle(result: SyncResult) {
  return result.itemsFailed > 0 ? 'Sync partial' : 'Sync complete'
}

function errorMessage(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback
}

/**
 * Query all connected Plaid items for the current user
 */
export function usePlaidItems() {
  return useQuery({
    queryKey: ['plaid-items'],
    queryFn: () => getPlaidItems(),
    staleTime: 5 * 60 * 1000, // Accounts don't change often
  })
}

/**
 * Sync a specific Plaid item, or all active items: transactions and balances
 * in one go. The only sync the app offers (Accounts, Settings, Reports).
 */
export function useSyncBanks() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (plaidItemId?: string) => {
      const promise = syncPlaidTransactions(plaidItemId)
      toast.promise(promise, {
        loading: 'Syncing your banks...',
        success: (result) => ({
          message: syncToastTitle(result),
          description: describeSyncResult(result),
        }),
        error: (err) => errorMessage(err, 'Sync failed'),
      })
      return promise
    },
    onSuccess: () => {
      void invalidateLedger(queryClient)
    },
  })
}

/**
 * Re-authenticate a Plaid item after ERROR or REAUTH_REQUIRED
 */
export function useReauthorizePlaidItem() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: string) => reauthorizePlaidItem(id),
    onSuccess: (result) => {
      if (result.stillNeedsReconnect) {
        toast.error('Still needs reconnecting', {
          description: 'The bank did not accept the sign-in. Try Reconnect again.',
        })
      } else {
        toast.success('Reconnected', { description: 'Connection restored, syncing now' })
      }
      // Reconnecting runs the sync, so the same things can change.
      void invalidateLedger(queryClient)
    },
    onError: (err) => {
      toast.error(errorMessage(err, 'Re-authentication failed'))
    },
  })
}

/**
 * Disconnect a Plaid item by ID
 */
export function useDisconnectPlaidItem() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: string) => disconnectPlaidItem(id),
    onSuccess: (result) => {
      if (!result.success) {
        toast.error('Still connected', {
          description: 'Plaid did not confirm the disconnect. Try again in a few minutes.',
        })
        return
      }
      toast.success('Bank disconnected', {
        description: 'Transaction history kept',
      })
      // The bank's accounts fall back to their recorded balances.
      void invalidateLedger(queryClient)
    },
    onError: (err) => {
      toast.error(errorMessage(err, 'Disconnect failed'))
    },
  })
}

/**
 * Callback for PlaidLinkButton's onSuccess. The button does not refresh any
 * saved query itself, so without this a page keeps showing what it had before
 * the bank connected.
 */
export function usePlaidConnected() {
  const queryClient = useQueryClient()
  return useCallback(() => {
    for (const queryKey of PLAID_CONNECT_QUERY_KEYS) {
      queryClient.invalidateQueries({ queryKey: [...queryKey] })
    }
  }, [queryClient])
}
