import type { CategoryType } from '@prisma/client'
import { sideOf } from './cashflow'

/**
 * Spending and income for a list of transactions, by category type and with
 * signs kept, the way Reports (sideOf) adds them. A refund in a spending
 * category lowers spending; it is never income. Uncategorised rows count by
 * sign. Pure, pinned by
 * tests/unit/ledger-totals.spec.ts.
 */

export interface TotalsRow {
  amount: number
  categoryType: CategoryType | null | undefined
  /** False for hidden rows, transfers and card payments, which never count. */
  counts: boolean
}

/** A listed transaction's amount in the base currency (listTransactions), for adding rows. */
export function baseAmountOf(t: { amount: unknown; baseAmount?: number }): number {
  const n = Number(t.baseAmount ?? t.amount)
  return Number.isFinite(n) ? n : 0
}

export interface LedgerTotals {
  /** Net money out on FIXED and PERSONAL categories and uncategorised rows. Negative when refunds outweigh it. */
  spending: number
  /** Net money in on INCOME categories, and uncategorised money in. */
  income: number
}

export function ledgerTotals(rows: Iterable<TotalsRow>): LedgerTotals {
  let spending = 0
  let income = 0
  for (const r of rows) {
    if (!r.counts || !Number.isFinite(r.amount)) continue
    const side = sideOf({ amount: r.amount, categoryType: r.categoryType ?? null })
    if (side === 'income') income += r.amount
    else if (side === 'expense') spending -= r.amount
  }
  return { spending, income }
}

/**
 * The one figure a day heading shows. Spending first, as a plain amount; on a
 * day with no net spending, the money in: income (signed, so a reversal reads
 * −$), else refunds that outweigh the day's purchases (+$). Null when the day
 * nets to nothing.
 */
export type DayFigure = { kind: 'spending'; value: number } | { kind: 'in'; value: number }

export function dayFigure(totals: LedgerTotals): DayFigure | null {
  if (totals.spending > 0) return { kind: 'spending', value: totals.spending }
  if (totals.income !== 0) return { kind: 'in', value: totals.income }
  if (totals.spending < 0) return { kind: 'in', value: -totals.spending }
  return null
}
