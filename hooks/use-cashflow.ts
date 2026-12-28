'use client'

import { useQuery } from '@tanstack/react-query'
import { getCashflow } from '@/actions/finance/cashflow'
import { CASHFLOW_KEY } from './report-queries'

/** Cash flow by month (last 12) and the Sankey for `from`–`to` (`YYYY-MM-DD`). */
export function useCashflow(from: string, to: string) {
  return useQuery({
    queryKey: [CASHFLOW_KEY, from, to],
    queryFn: () => getCashflow({ from, to }),
    enabled: !!from && !!to,
  })
}
