'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getMonthClose,
  getMonthlyReview,
  getReviewNotice,
  listReviewMonths,
  markMonthReviewed,
  recalculateMonthlyReview,
  reopenMonthReview,
} from '@/actions/finance/monthly-review'
import { MONTHLY_REVIEW_KEY, invalidateBalances } from './report-queries'

export const reviewKeys = {
  all: [MONTHLY_REVIEW_KEY] as const,
  months: () => [...reviewKeys.all, 'months'] as const,
  month: (month: string) => [...reviewKeys.all, 'month', month] as const,
  close: (month: string) => [...reviewKeys.all, 'close', month] as const,
  notice: () => [...reviewKeys.all, 'notice'] as const,
}

/** Finished months from 2025-01, newest first, with their review status. */
export function useReviewMonths() {
  return useQuery({ queryKey: reviewKeys.months(), queryFn: () => listReviewMonths() })
}

/** One month's review: saved figures when reviewed, otherwise computed now. */
export function useMonthlyReview(month: string) {
  return useQuery({
    queryKey: reviewKeys.month(month),
    queryFn: () => getMonthlyReview(month),
  })
}

/** What blocks the month's close, and each account's month-end balance. */
export function useMonthClose(month: string) {
  return useQuery({
    queryKey: reviewKeys.close(month),
    queryFn: () => getMonthClose(month),
  })
}

/** Figures recomputed from today's data; nothing is saved. */
export function useRecalculateReview() {
  return useMutation({ mutationFn: (month: string) => recalculateMonthlyReview(month) })
}

export function useMarkReviewed() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (args: { month: string; notes: string; recalculate?: boolean }) =>
      markMonthReviewed(args.month, args.notes, { recalculate: args.recalculate }),
    // Closing writes month-end balances, which net worth, goals and runway read.
    onSuccess: () => void invalidateBalances(queryClient),
  })
}

/** Reopen a reviewed month; this also unlocks its month-end balances. */
export function useReopenReview() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (month: string) => reopenMonthReview(month),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: reviewKeys.all }),
  })
}

/** Last month when it still needs a review, else null. For the Home notices. */
export function useReviewNotice() {
  return useQuery({ queryKey: reviewKeys.notice(), queryFn: () => getReviewNotice() })
}
