'use server'

import { revalidatePath } from 'next/cache'
import { setCountsAsRunway as setCountsAsRunwayFor } from '@/lib/finance/account-mutations'
import { loadPersonalRunway, type PersonalRunwayView } from '@/lib/finance/personal-runway'
import { getCurrentUserId } from './auth'

export async function getPersonalRunway(): Promise<PersonalRunwayView> {
  return loadPersonalRunway(await getCurrentUserId())
}

export async function setCountsAsRunway(accountId: string, countsAsRunway: boolean) {
  const userId = await getCurrentUserId()
  if (typeof countsAsRunway !== 'boolean') throw new Error('Invalid value')
  const result = await setCountsAsRunwayFor(userId, accountId, countsAsRunway, 'web')
  if (!result.ok) throw new Error(result.error)
  revalidatePath('/runway')
  return { success: true }
}
