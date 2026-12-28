'use server'

import { loadBudgetMonth, type BudgetMonthResult } from '@/lib/finance/budget-month'
import { setBudgetLine } from '@/lib/finance/mutations'
import { getCurrentUserId } from './auth'

export type { BudgetGroupMember, BudgetMonthResult } from '@/lib/finance/budget-month'

/**
 * One budget month. Delegates to lib/finance/budget-month.ts loadBudgetMonth —
 * one implementation, shared with the finance API.
 */
export async function getBudgetMonth(month: string): Promise<BudgetMonthResult> {
  const userId = await getCurrentUserId()
  return loadBudgetMonth(userId, month)
}

export interface SetBudgetAmountInput {
  month: string
  categoryId?: string | null
  groupId?: string | null
  /** Null removes the line; 0 stores a zero budget. */
  amount: number | null
}

/**
 * Upserts one budget line. Null removes the line; 0 stores a zero budget. Delegates to
 * lib/finance/mutations.ts setBudgetLine, shared with the finance API.
 */
export async function setBudgetAmount(input: SetBudgetAmountInput): Promise<{ ok: true }> {
  const userId = await getCurrentUserId()
  const result = await setBudgetLine(userId, input, 'web')
  if (!result.ok) {
    const notFound = result.code === 'CATEGORY_NOT_FOUND' || result.code === 'GROUP_NOT_FOUND'
    throw new Error(notFound ? 'Category not found' : result.error)
  }
  return { ok: true }
}
