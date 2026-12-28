'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  archiveGoal,
  createGoal,
  deleteGoal,
  listGoals,
  moveGoal,
  recordGoalValue,
  restoreGoal,
  updateGoal,
} from '@/actions/goals'
import type { GoalFormInput } from '@/lib/finance/goal-progress'
import { GOALS_KEY } from './report-queries'

export const goalKeys = {
  all: [GOALS_KEY] as const,
  list: (archived: boolean) => [...goalKeys.all, 'list', { archived }] as const,
}

/** Goals with current value, progress and pace. Active unless `archived`. */
export function useGoals(archived = false) {
  return useQuery({
    queryKey: goalKeys.list(archived),
    queryFn: () => listGoals({ archived }),
  })
}

function useGoalMutation<TArgs extends unknown[]>(fn: (...args: TArgs) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (args: TArgs) => fn(...args),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: goalKeys.all }),
  })
}

export const useCreateGoal = () => useGoalMutation<[GoalFormInput]>(createGoal)
export const useUpdateGoal = () => useGoalMutation<[string, GoalFormInput]>(updateGoal)
export const useArchiveGoal = () => useGoalMutation<[string]>(archiveGoal)
export const useDeleteGoal = () => useGoalMutation<[string]>(deleteGoal)
export const useRestoreGoal = () => useGoalMutation<[string]>(restoreGoal)
export const useMoveGoal = () => useGoalMutation<[string, 'up' | 'down']>(moveGoal)
export const useRecordGoalValue = () =>
  useGoalMutation<[string, number, string | undefined]>(recordGoalValue)
