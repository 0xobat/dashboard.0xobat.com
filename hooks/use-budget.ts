'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getBudgetMonth,
  setBudgetAmount,
  type SetBudgetAmountInput,
} from '@/actions/finance/budget'
import { goalKeys } from './use-goals'
import { BUDGET_KEY, WEEKLY_ALLOWANCE_KEY } from './report-queries'

export const budgetKeys = {
  all: [BUDGET_KEY] as const,
  month: (month: string) => [...budgetKeys.all, month] as const,
}

/** One budget month (sections, totals, group members). */
export function useBudgetMonth(month: string) {
  return useQuery({
    queryKey: budgetKeys.month(month),
    queryFn: () => getBudgetMonth(month),
    enabled: !!month,
  })
}

/** Budget edits move the budget months, the weekly allowance and goal contributions built on them. */
function invalidateBudget(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: budgetKeys.all })
  queryClient.invalidateQueries({ queryKey: [WEEKLY_ALLOWANCE_KEY] })
  queryClient.invalidateQueries({ queryKey: goalKeys.all })
}

/** Rollover carries into later months, so every cached month is refreshed. */
export function useSetBudgetAmount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: SetBudgetAmountInput) => setBudgetAmount(input),
    onSuccess: () => invalidateBudget(queryClient),
  })
}
