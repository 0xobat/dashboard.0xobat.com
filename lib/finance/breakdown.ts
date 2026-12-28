import type { CategoryType } from '@prisma/client'
import { sideOf } from './cashflow'

/**
 * Rows for the income and expense breakdowns on Reports. Pure, pinned by
 * tests/unit/breakdown.spec.ts.
 *
 * Category totals are signed (money out negative). They stay signed through
 * every addition, so a category with a net refund lowers its group instead of
 * adding to it. `amount` is then expressed in the breakdown's own direction:
 * positive is spending for `expense` and income for `income`; negative is a net
 * refund (or a net reversal of income).
 */

export interface BreakdownItem {
  categoryId: string
  categoryName: string
  /** Null is uncategorised money, counted by sign. */
  categoryType: CategoryType | null
  total: number
}

const UNCATEGORISED = 'Uncategorised'

/** A cash flow summary's uncategorised money as breakdown items, so the lists add up to it. */
export function uncategorisedItems(s: {
  uncategorisedIn: number
  uncategorisedOut: number
}): BreakdownItem[] {
  return [
    { categoryId: 'uncategorised-in', total: s.uncategorisedIn },
    { categoryId: 'uncategorised-out', total: s.uncategorisedOut },
  ].map((i) => ({ ...i, categoryName: UNCATEGORISED, categoryType: null }))
}

export interface BreakdownRow {
  key: string
  label: string
  amount: number
  categoryId?: string
}

export const GROUP_LABEL: Record<CategoryType, string> = {
  INCOME: 'Income',
  FIXED: 'Fixed',
  INVESTMENT: 'Investments',
  PERSONAL: 'Personal',
  TRANSFER: 'Transfers',
}

export function breakdownRows(
  breakdown: BreakdownItem[],
  kind: 'income' | 'expense',
  view: 'category' | 'group'
): BreakdownRow[] {
  // The Cash flow section's rule: transfers and investments are neither side.
  const items = breakdown.filter(
    (item) => sideOf({ amount: item.total, categoryType: item.categoryType }) === kind
  )
  const direction = kind === 'income' ? 1 : -1
  const signed = (n: number) => (Number.isFinite(n) ? n : 0)

  let rows: BreakdownRow[]
  if (view === 'category') {
    rows = items.map((item) => ({
      key: item.categoryId,
      label: item.categoryName,
      amount: direction * signed(item.total),
      ...(item.categoryType ? { categoryId: item.categoryId } : {}),
    }))
  } else {
    const groups = new Map<string, number>()
    for (const item of items) {
      const label = item.categoryType ? GROUP_LABEL[item.categoryType] : UNCATEGORISED
      groups.set(label, (groups.get(label) ?? 0) + signed(item.total))
    }
    rows = Array.from(groups, ([label, total]) => ({
      key: label,
      label,
      amount: direction * total,
    }))
  }

  return rows.filter((r) => r.amount !== 0).sort((a, b) => b.amount - a.amount)
}
