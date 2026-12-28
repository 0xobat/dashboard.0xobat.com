import type { CategoryType } from '@prisma/client'
import { budgetMove, type BudgetMoveSource } from '@/lib/finance/budget-buckets'

/**
 * What the delete dialog says moves with the transactions. It has to match what
 * deleteCategory (lib/finance/mutations.ts) does, so both read budgetMove.
 * `target` is the chosen category's type, null until one is chosen.
 */
export function categoryMoveHint(from: BudgetMoveSource, target: CategoryType | null): string {
  if (target === null) return 'Its rules and recurring items move too.'
  if (target === 'TRANSFER') {
    const rest = 'Its rules and recurring items move too.'
    return from.type === 'TRANSFER'
      ? rest
      : `${rest} Any budget amounts and goal links are removed, because the new category is for transfers.`
  }
  const move = budgetMove(from, target)
  if (move === 'all') return 'Its rules, budget amounts, recurring items and goal links move too.'

  const rest = 'Its rules, recurring items and goal links move too.'
  if (move === 'used-months') {
    return `${rest} This category is hidden, so its budget amounts move only for months it has transactions in.`
  }
  if (from.type === 'TRANSFER') return rest
  const why =
    from.type !== 'INCOME' && target === 'INCOME'
      ? 'the new category is income'
      : from.type === 'INCOME' && target !== 'INCOME'
        ? 'the new category is not income'
        : 'this category has no budget line of its own'
  return `${rest} Any budget amounts are removed, because ${why}.`
}
