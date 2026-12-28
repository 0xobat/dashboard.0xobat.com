import type { BudgetMonthResult } from '@/lib/finance/budget-month'
import type { GoalContribution, GoalView } from '@/lib/finance/goal-progress'

/**
 * The link between a goal and the budget category that feeds it. Pure, pinned
 * by tests/unit/goal-contribution.spec.ts.
 */

type Month = Pick<BudgetMonthResult, 'month' | 'buckets' | 'sections'>

/** Every line a goal can link to: the Budget screen's categories, then income. */
export function linkableLines(budget: Pick<Month, 'buckets' | 'sections'>) {
  const income = budget.sections.find((s) => s.key === 'INCOME')
  return [
    ...budget.buckets.map((b) => ({ key: b.key as string, label: b.label, lines: b.lines })),
    ...(income ? [{ key: 'INCOME', label: income.label, lines: income.lines }] : []),
  ]
    .map((g) => ({ ...g, lines: g.lines.filter((l) => l.kind === 'category') }))
    .filter((g) => g.lines.length > 0)
}

/** What the category's budget line puts toward a goal in `budget`'s month. */
export function contributionFrom(
  budget: Month,
  category: { id: string; name: string }
): GoalContribution {
  const line = linkableLines(budget)
    .flatMap((g) => g.lines)
    .find((l) => l.id === category.id)
  return {
    categoryId: category.id,
    categoryName: category.name,
    month: budget.month,
    planned: line?.hasBudget ? line.budget : null,
    actual: line ? line.actual : null,
  }
}

/** Goals by the category that feeds them, in goal order. */
export function goalsByCategory(goals: GoalView[]): Map<string, GoalView[]> {
  const out = new Map<string, GoalView[]>()
  for (const g of goals) {
    if (!g.contribution) continue
    const id = g.contribution.categoryId
    out.set(id, [...(out.get(id) ?? []), g])
  }
  return out
}
