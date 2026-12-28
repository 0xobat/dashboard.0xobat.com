'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  acceptSuggestion,
  createStream,
  getRecurring,
  getSuggestions,
  ignoreStream,
  updateStream,
  type NewStream,
  type StreamUpdate,
} from '@/actions/finance/recurring'
import { RECURRING_KEY } from './report-queries'

export const recurringKeys = {
  all: [RECURRING_KEY] as const,
  month: (month: string) => [...recurringKeys.all, 'month', month] as const,
  suggestions: () => [...recurringKeys.all, 'suggestions'] as const,
}

export function useRecurring(month: string) {
  return useQuery({
    queryKey: recurringKeys.month(month),
    queryFn: () => getRecurring(month),
  })
}

export function useRecurringSuggestions() {
  return useQuery({
    queryKey: recurringKeys.suggestions(),
    queryFn: () => getSuggestions(),
  })
}

function useRecurringMutation<TArgs extends unknown[]>(fn: (...args: TArgs) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (args: TArgs) => fn(...args),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: recurringKeys.all }),
  })
}

export function useAcceptSuggestion() {
  return useRecurringMutation<[string, string]>(acceptSuggestion)
}

export function useIgnoreStream() {
  return useRecurringMutation<[Parameters<typeof ignoreStream>[0]]>(ignoreStream)
}

export function useUpdateStream() {
  return useRecurringMutation<[string, StreamUpdate]>(updateStream)
}

export function useCreateStream() {
  return useRecurringMutation<[NewStream]>(createStream)
}
