'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { categorizeUncategorized } from '@/actions/finance'
import { invalidateTransactions } from './report-queries'

export function useCategorizeUncategorized() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (month: string) => categorizeUncategorized(month),
    onSuccess: () => void invalidateTransactions(queryClient),
    onError: () => toast.error('Could not categorise these transactions. Try again.'),
  })
}
