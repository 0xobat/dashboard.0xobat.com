import type { AccountType, GoalKind, GoalStatus } from '@prisma/client'
import { isLiability } from '@/lib/finance/account-types'
import type { RevenueGoalDetail, RevenuePeriod } from '@/lib/finance/business'
import { isCalendarDay } from '@/lib/finance/calendar-day'
import { dayInZone } from '@/lib/finance/weekly-allowance'

/**
 * Goal progress arithmetic, kept free of Prisma so it can be tested directly.
 *
 * Status is derived rather than stored. The stored field had already drifted —
 * "Reach $50K Net Worth" read NOT_STARTED at 83% of target — and a hand-set
 * status next to a computed bar can only ever contradict it.
 */

/** GoalStatus plus MISSED, which is derived and has no stored counterpart. */
export type DerivedGoalStatus = GoalStatus | 'MISSED'

export interface GoalProgressView {
  /** Signed sum of the goal's account set. */
  current: number
  target: number | null
  /** 0–100, clamped so the bar cannot overflow. Null when the target is unanswerable. */
  pct: number | null
  remaining: number | null
  status: DerivedGoalStatus
  isOverdue: boolean
}

export interface GoalProgressInput {
  targetValue: number | null
  targetDate: Date | null
  status: GoalStatus
}

/**
 * Net value of a set of accounts. Liabilities are stored positive and subtract,
 * identical to getNetWorthHistory — so an ALL_ACCOUNTS goal and the net-worth
 * headline agree by construction rather than by coincidence.
 */
export function sumAccountBalances(entries: Array<{ balance: number; type: AccountType }>): number {
  return entries.reduce((sum, e) => sum + (isLiability(e.type) ? -e.balance : e.balance), 0)
}

export function computeGoalProgress(
  goal: GoalProgressInput,
  current: number,
  now: Date,
  timeZone: string
): GoalProgressView {
  const target = goal.targetValue
  const answerable = target !== null && target > 0

  // A target of zero or less is trivially satisfied by any balance, so it is
  // not answerable rather than complete.
  const pct = answerable ? Math.min(Math.max((current / target) * 100, 0), 100) : null
  const remaining = answerable ? Math.max(target - current, 0) : null

  const met = answerable && current >= target
  // The target date is a calendar day (UTC midnight): the goal has all of it, in the user's time zone.
  const pastDue =
    goal.targetDate !== null &&
    dayInZone(now, timeZone) > goal.targetDate.toISOString().slice(0, 10)

  const status: DerivedGoalStatus =
    goal.status === 'ABANDONED'
      ? 'ABANDONED'
      : !answerable
        ? 'NOT_STARTED'
        : met
          ? 'COMPLETED'
          : pastDue
            ? 'MISSED'
            : current > 0
              ? 'IN_PROGRESS'
              : 'NOT_STARTED'

  return { current, target, pct, remaining, status, isOverdue: pastDue && !met }
}

// ============================================================================
// GOAL KINDS
// ============================================================================

/** Everything the goal form collects, for create and update. */
export interface GoalFormInput {
  title: string
  kind: GoalKind
  /** Null when no target is set yet. */
  targetValue: number | null
  /** YYYY-MM-DD, or null for no date. */
  targetDate: string | null
  /** SAVINGS only; ignored for every other kind. */
  accountIds: string[]
  /** REVENUE only: a yearly (default) or monthly target. */
  revenuePeriod?: RevenuePeriod
  /** Budget category that feeds the goal; null for none. */
  categoryId?: string | null
}

/** What a goal's linked budget line puts toward it this month. */
export interface GoalContribution {
  categoryId: string
  categoryName: string
  /** 'YYYY-MM' the figures are for. */
  month: string
  /** The line's monthly target. Null when it has none. */
  planned: number | null
  /** Moved so far this month, net. Null when the category is not a line on the Budget screen. */
  actual: number | null
}

/** A goal as the Goals screen and the Home widget show it. JSON-safe. */
export interface GoalView {
  id: string
  title: string
  kind: GoalKind
  priority: number
  isActive: boolean
  targetValue: number | null
  /** ISO date string, or null. */
  targetDate: string | null
  accountIds: string[]
  accountNames: string[]
  /** Null when the kind has no answer yet (REVENUE without a current snapshot, CUSTOM with no entry, no balances). */
  current: number | null
  /** Date of the latest hand-entered value (CUSTOM), ISO, or null. */
  latestManualAt: string | null
  /** Null when `current` is null. */
  progress: GoalProgressView | null
  /** Amount needed per month to reach the target by its date. */
  pace: { perMonth: number; months: number } | null
  /** REVENUE only: the period and the snapshot's month and year-to-date revenue. */
  revenue: RevenueGoalDetail | null
  /** Null when no budget category is linked. */
  contribution: GoalContribution | null
}

/**
 * The current value the goal form previews its pace against, or null for no
 * pace line. Only an edit of the same kind has a current value. A revenue
 * goal uses the figure for the period the form has selected (this month or
 * year to date), not the saved period's, and a monthly target has no pace to
 * a date because it starts again each month (as listGoalViews does).
 */
export function goalFormPreviewCurrent(
  goal: Pick<GoalView, 'kind' | 'current' | 'revenue'> | null,
  form: Pick<GoalFormInput, 'kind' | 'revenuePeriod'>
): number | null {
  if (!goal || goal.kind !== form.kind) return null
  if (form.kind !== 'REVENUE') return goal.current
  const period = form.revenuePeriod ?? 'year'
  if (period === 'month') return null
  return goal.revenue?.yearToDate ?? null
}

/**
 * Whether a goal may be deleted: only one the user owns (`null` when not
 * found) that is already archived. Active goals are archived, never deleted.
 */
export function goalDeleteProblem(goal: { isActive: boolean } | null): string | null {
  if (!goal) return 'Goal not found'
  if (goal.isActive) return 'Archive the goal before deleting it'
  return null
}

/** Checks the form before it is saved. Returns the first problem in words, or null. */
export function validateGoalInput(input: GoalFormInput): string | null {
  if (!input.title.trim()) return 'Give the goal a name'
  if (input.title.trim().length > 255) return 'Keep the name under 255 characters'
  if (input.targetValue !== null && !(Number.isFinite(input.targetValue) && input.targetValue > 0))
    return 'Set a target above $0, or leave it empty'
  if (input.targetDate !== null && !isCalendarDay(input.targetDate)) return 'Pick a valid date'
  return null
}

/**
 * New priorities after moving one goal up or down a place. Returns every goal
 * whose priority changes, with priorities renumbered 0..n-1 in display order so
 * ties from older data cannot make a move a no-op. Empty when the move is not possible.
 */
export function movePriorities(
  orderedIds: string[],
  id: string,
  direction: 'up' | 'down'
): { id: string; priority: number }[] {
  const from = orderedIds.indexOf(id)
  if (from < 0) return []
  const to = direction === 'up' ? from - 1 : from + 1
  if (to < 0 || to >= orderedIds.length) return []
  const next = [...orderedIds]
  ;[next[from], next[to]] = [next[to]!, next[from]!]
  return next.map((goalId, priority) => ({ id: goalId, priority }))
}
