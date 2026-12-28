'use client'

import { useQuery } from '@tanstack/react-query'
import { getWeeklyAllowance } from '@/actions/finance/weekly-allowance'
import { WEEKLY_ALLOWANCE_KEY } from './report-queries'

/**
 * Left to spend this week from the flexible budget. Refreshed with the other
 * transaction figures (TRANSACTION_KEYS) and by budget edits.
 */
export function useWeeklyAllowance() {
  return useQuery({
    queryKey: [WEEKLY_ALLOWANCE_KEY],
    queryFn: () => getWeeklyAllowance(),
  })
}
