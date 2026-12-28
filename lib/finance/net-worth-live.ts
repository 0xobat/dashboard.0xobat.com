import type { AccountType } from '@prisma/client'
import { isLiability } from './account-types'
import { balanceToday, type BalanceSources } from './account-status'
import type { BaseSnapshot } from './account-totals'

/**
 * Net worth today, from account balances. One calculation for the Accounts
 * headline and group totals, the dashboard card, net-worth goals and the
 * finance API, so they agree by construction. Month-end snapshots stay the
 * history (and the Monthly review's figures); today is a point appended to it.
 * Pure, pinned by tests/unit/net-worth-live.spec.ts.
 */

export interface LiveAccount extends BalanceSources {
  id: string
}

export interface LiveNetWorth {
  /** Assets minus liabilities in the base currency; null when no account has a balance. */
  total: number | null
  assets: number
  /** Stored positive. */
  liabilities: number
  /** Base-currency total per account type, liabilities positive. */
  byType: Record<AccountType, number>
  /** Each account's balance converted to the base currency; absent when it has none. */
  baseBalances: Map<string, number>
}

/** Adds each account's balance today (balanceToday), liabilities subtracted. */
export function liveNetWorth(accounts: readonly LiveAccount[]): LiveNetWorth {
  const byType: Record<AccountType, number> = {
    CASH: 0,
    INVESTMENT: 0,
    OTHER: 0,
    CREDIT_CARD: 0,
    DEBT: 0,
  }
  const baseBalances = new Map<string, number>()
  let assets = 0
  let liabilities = 0
  for (const account of accounts) {
    const today = balanceToday(account)
    if (!today) continue
    const base = today.baseBalance
    baseBalances.set(account.id, base)
    byType[account.type] += base
    if (isLiability(account.type)) liabilities += base
    else assets += base
  }
  return {
    total: baseBalances.size > 0 ? assets - liabilities : null,
    assets,
    liabilities,
    byType,
    baseBalances,
  }
}

export interface MonthTotal {
  month: string
  total: number
}

export type SeriesPoint = MonthTotal & { today?: true }

/**
 * Month-end totals (newest first) with today's total as the newest point.
 * Snapshots for the current month or later are not month-ends yet, so today
 * stands in for them. Without a live total the month-ends come back as they are.
 */
export function withTodayPoint(
  history: readonly MonthTotal[],
  today: { month: string; total: number | null }
): SeriesPoint[] {
  const ends = history.filter((h) => h.month < today.month)
  if (today.total == null) return [...ends]
  return [{ month: today.month, total: today.total, today: true }, ...ends]
}

/** The newest month-end before `currentMonth`, from history newest first. */
export function lastMonthEndBefore<T extends MonthTotal>(
  history: readonly T[],
  currentMonth: string
): T | null {
  return history.find((h) => h.month < currentMonth) ?? null
}

/** A month of getNetWorthHistory, as the month-end figures read it. */
export interface MonthEnd extends MonthTotal {
  snapshots: readonly BaseSnapshot[]
  carried: readonly BaseSnapshot[]
}

/**
 * History (newest first) with the last finished month-end filled in: an
 * account not entered for it yet counts its last earlier balance, as it does
 * in today's total. Without this, a month-end that is half entered compares as
 * a gain of every account still missing. Older months stay as saved.
 */
export function comparableMonthEnds(
  history: readonly MonthEnd[],
  currentMonth: string
): (MonthTotal & { snapshots: BaseSnapshot[] })[] {
  const last = lastMonthEndBefore(history, currentMonth)
  return history.map(({ month, total, snapshots, carried }) =>
    month === last?.month
      ? {
          month,
          total: carried.reduce(
            (sum, c) => sum + (isLiability(c.account.type) ? -c.baseBalance : c.baseBalance),
            total
          ),
          snapshots: [...snapshots, ...carried],
        }
      : { month, total, snapshots: [...snapshots] }
  )
}

export interface NetWorthChange {
  /** The month-end compared with. */
  month: string
  previousTotal: number
  amount: number
  pct: number | null
}

/** Today against an earlier month-end; null when either side is missing. */
export function netWorthChange(
  today: number | null,
  base: MonthTotal | null | undefined
): NetWorthChange | null {
  if (today == null || !base) return null
  const amount = today - base.total
  return {
    month: base.month,
    previousTotal: base.total,
    amount,
    pct: base.total !== 0 ? (amount / Math.abs(base.total)) * 100 : null,
  }
}
