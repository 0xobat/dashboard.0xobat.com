'use client'

import { useQuery } from '@tanstack/react-query'
import { getSavingInvesting } from '@/actions/finance/saving'
import { SAVING_INVESTING_KEY } from './report-queries'

/** Saving and investing by month (last 12) with 12-month totals and investment growth. */
export function useSavingInvesting() {
  return useQuery({
    queryKey: [SAVING_INVESTING_KEY],
    queryFn: () => getSavingInvesting(),
  })
}
