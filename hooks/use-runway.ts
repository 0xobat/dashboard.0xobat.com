'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getPersonalRunway, setCountsAsRunway } from '@/actions/finance/runway-screen'
import { updateSettings, type SettingsPatch } from '@/actions/finance/settings'
import { PERSONAL_RUNWAY_KEY } from './report-queries'

const KEY = [PERSONAL_RUNWAY_KEY] as const

export function usePersonalRunway() {
  return useQuery({ queryKey: KEY, queryFn: () => getPersonalRunway() })
}

export function useSetCountsAsRunway() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ accountId, value }: { accountId: string; value: boolean }) =>
      setCountsAsRunway(accountId, value),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: KEY })
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
  })
}

export function useUpdateSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (patch: SettingsPatch) => updateSettings(patch),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  })
}
