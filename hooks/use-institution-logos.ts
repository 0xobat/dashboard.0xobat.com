'use client'

import { useQuery } from '@tanstack/react-query'
import { getInstitutionLogos } from '@/actions/finance/institution-logos'

/** All institution logos, fetched once per session and shared by every badge. */
export function useInstitutionLogos() {
  return useQuery({
    queryKey: ['institution-logos'],
    queryFn: () => getInstitutionLogos(),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  })
}
