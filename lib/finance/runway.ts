import type { CategoryType } from '@prisma/client'
import { savingsRateOf } from './cashflow'
import { monthInZone } from './snapshot-months'

/**
 * Pure runway and savings-rate maths over ledger rows. No database access, so
 * the rules are pinned by tests/unit/runway.spec.ts.
 *
 * Windows are made of complete calendar months only: the current month is
 * never included, or both numbers would swing as the month fills in.
 */

/** One ledger row, already filtered to non-transfer, non-excluded. */
export interface LedgerRow {
  date: Date
  amount: number
  categoryType: CategoryType | null
}

export interface SavingsRate {
  /** Percent of income kept across the window. Null when there is nothing to divide by. */
  rate: number | null
  /** How many months in the window have any ledger rows. */
  months: number
  /** Oldest and newest month in the window, for labelling. */
  from: string | null
  to: string | null
}

const monthKey = (date: Date) => date.toISOString().slice(0, 7)

/** The `count` complete calendar months before `today`, newest first, as 'YYYY-MM', in the user's time zone. */
export function completeMonthsBefore(today: Date, count: number, timeZone: string): string[] {
  const [year, month] = monthInZone(today, timeZone).split('-').map(Number) as [number, number]
  const months: string[] = []
  for (let i = 1; i <= count; i++) {
    months.push(monthKey(new Date(Date.UTC(year, month - 1 - i, 1))))
  }
  return months
}

/**
 * Savings rate over the window: (income − fixed − personal) ÷ income × 100,
 * summed over the window then divided (savingsRateOf in lib/finance/cashflow.ts).
 *
 * INVESTMENT rows are ignored, so investing counts as saved, not spent.
 * Uncategorised rows count by sign, as Reports cash flow does.
 */
export function savingsRateFrom(rows: LedgerRow[], months: string[]): SavingsRate {
  const window = new Set(months)
  const seen = new Set<string>()
  let income = 0
  let outgoings = 0

  for (const r of rows) {
    const key = monthKey(r.date)
    if (!window.has(key)) continue
    seen.add(key)
    if (r.categoryType === 'INCOME' || (r.categoryType === null && r.amount > 0)) income += r.amount
    else if (r.categoryType === 'FIXED' || r.categoryType === 'PERSONAL' || r.categoryType === null)
      outgoings -= r.amount
  }

  if (seen.size === 0) return { rate: null, months: 0, from: null, to: null }

  const sorted = [...seen].sort()
  return {
    rate: savingsRateOf(income, outgoings),
    months: seen.size,
    from: sorted[0] ?? null,
    to: sorted[sorted.length - 1] ?? null,
  }
}
