'use server'

import { loadWeeklyAllowance } from '@/lib/finance/weekly-allowance-load'
import type { WeeklyAllowance } from '@/lib/finance/weekly-allowance'
import { getCurrentUserId } from './auth'

export type { WeeklyAllowance } from '@/lib/finance/weekly-allowance'

/**
 * This week's flexible allowance for the Home card. Delegates to
 * lib/finance/weekly-allowance-load.ts, shared with the finance API.
 */
export async function getWeeklyAllowance(): Promise<WeeklyAllowance> {
  const userId = await getCurrentUserId()
  return loadWeeklyAllowance(userId)
}
