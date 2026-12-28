'use server'

import type { BusinessView } from '@/lib/finance/business'
import { loadBusinessView } from '@/lib/finance/business-snapshots'
import { getCurrentUserId } from './auth'

/** The latest Venn snapshot for the Business screen, the Runway tab and Home. */
export async function getBusinessView(): Promise<BusinessView> {
  return loadBusinessView(await getCurrentUserId())
}
