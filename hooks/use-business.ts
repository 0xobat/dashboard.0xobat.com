'use client'

import { useQuery } from '@tanstack/react-query'
import { getBusinessView } from '@/actions/finance/business'

export const BUSINESS_KEY = ['business'] as const

/** The latest Venn snapshot with its age, staleness, period figures and runway. */
export function useBusinessView({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: BUSINESS_KEY, queryFn: () => getBusinessView(), enabled })
}
