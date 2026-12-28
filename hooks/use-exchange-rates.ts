'use client'

import { useQuery } from '@tanstack/react-query'
import { getFxRates } from '@/actions/finance/exchange-rates'

/** Exchange rates to CAD per month, and whether they are stale. Empty with CAD accounts only. */
export function useExchangeRates() {
  return useQuery({
    queryKey: ['exchange-rates'],
    queryFn: () => getFxRates(),
    staleTime: 5 * 60 * 1000,
  })
}
