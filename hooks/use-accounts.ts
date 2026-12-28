'use client'

import { useQuery } from '@tanstack/react-query'
import { getAccounts, getNWHistory } from '@/actions/finance'

/**
 * Query accounts with optional filter.
 * No filter = all active accounts (for net worth tracker).
 * tracksCashflow: true = cashflow accounts only (for transaction filtering).
 */
export function useAccounts(filter?: { tracksCashflow?: boolean }) {
  return useQuery({
    queryKey: ['accounts', filter],
    queryFn: () => getAccounts(filter),
    staleTime: 5 * 60 * 1000,
  })
}

/**
 * Query net worth history
 */
export function useNWHistory(months?: number) {
  return useQuery({
    queryKey: ['nw-history', months],
    queryFn: () => getNWHistory(months),
  })
}
