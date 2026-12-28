'use server'

import { getCurrentUserId } from './auth'
import { loadFx, type LoadedFx } from '@/lib/finance/fx-rates'

/** The stored month rates and how fresh they are (lib/finance/fx-rates.ts). */
export async function getFxRates(): Promise<LoadedFx> {
  await getCurrentUserId()
  return loadFx()
}
