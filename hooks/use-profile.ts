'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getProfile, updateProfile } from '@/actions/finance/profile'
import type { Profile, ProfilePatch } from '@/lib/finance/profile'
import { DEFAULT_TIME_ZONE } from '@/lib/finance/time-zone'

export const PROFILE_KEY = ['profile'] as const

/**
 * The display name, time zone and module switches. One query shared by the shell, the
 * dashboard and Settings; a save updates it at once, so it can stay fresh.
 */
export function useProfile() {
  return useQuery({
    queryKey: PROFILE_KEY,
    queryFn: () => getProfile(),
    staleTime: 5 * 60_000,
  })
}

/** False until the setting has loaded, so a Business surface never flashes while it is off. */
export function useBusinessEnabled(): boolean {
  return useProfile().data?.businessEnabled === true
}

/**
 * The user's time zone, for "today" and "this month" on screen. Until the
 * profile has loaded it is the default zone, the same on the server render
 * and the first client render; screens follow the saved zone once it arrives,
 * so they must not freeze a day or month taken from it in state.
 */
export function useTimeZone(): string {
  return useProfile().data?.timeZone ?? DEFAULT_TIME_ZONE
}

export function useUpdateProfile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (patch: ProfilePatch) => updateProfile(patch),
    onSuccess: (profile: Profile) => queryClient.setQueryData(PROFILE_KEY, profile),
    onSettled: (_profile, _error, patch) =>
      // A new time zone moves "today" and "this month" for every figure.
      patch.timeZone === undefined
        ? queryClient.invalidateQueries({ queryKey: PROFILE_KEY })
        : queryClient.invalidateQueries(),
  })
}
