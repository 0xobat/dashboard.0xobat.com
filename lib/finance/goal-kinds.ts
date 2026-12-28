import type { GoalKind } from '@prisma/client'
import { dayInZone } from '@/lib/finance/weekly-allowance'

/**
 * Current value per goal kind and the monthly pace a target needs.
 * Pure, pinned by tests/unit/goal-kinds.spec.ts.
 */

export interface GoalCurrentSources {
  /** Signed sum of the goal's account set (SAVINGS). */
  linkedBalances: number | null
  /** Today's net worth from account balances (NET_WORTH). */
  netWorth: number | null
  /** Latest GoalProgress value entered by hand (CUSTOM). */
  latestManual: number | null
  /** Revenue for the goal's period from the latest Venn snapshot (REVENUE). */
  revenue?: number | null
}

export interface PaceNeededInput {
  target: number
  current: number
  targetDate: Date | null
  today: Date
}

export interface PaceNeeded {
  /** Amount to add per month to reach the target on time. Zero once reached. */
  perMonth: number
  /** Months left, fractional. */
  months: number
}

/** Null when the kind's source has no answer yet (no snapshot, no balances, no entry). */
export function goalCurrent(goal: { kind: GoalKind }, sources: GoalCurrentSources): number | null {
  switch (goal.kind) {
    case 'SAVINGS':
      return sources.linkedBalances
    case 'NET_WORTH':
      return sources.netWorth
    case 'CUSTOM':
      return sources.latestManual
    case 'REVENUE':
      return sources.revenue ?? null
  }
}

const AVG_MONTH_DAYS = 365.25 / 12

/** Calendar months from `from` to `to`, the leftover days as a fraction. UTC. */
export function monthsBetween(from: Date, to: Date): number {
  const whole =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth())
  return whole + (to.getUTCDate() - from.getUTCDate()) / AVG_MONTH_DAYS
}

/** Today's calendar day in the user's time zone as UTC midnight, the way target dates are stored. */
export function paceDay(now: Date, timeZone: string): Date {
  return new Date(`${dayInZone(now, timeZone)}T00:00:00Z`)
}

/** Null without a target date, or once the target date has passed. */
export function paceNeeded({
  target,
  current,
  targetDate,
  today,
}: PaceNeededInput): PaceNeeded | null {
  if (!targetDate) return null
  const months = monthsBetween(today, targetDate)
  if (months <= 0) return null
  const perMonth = Math.round((Math.max(target - current, 0) / months) * 100) / 100
  return { perMonth, months }
}
