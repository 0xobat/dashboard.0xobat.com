import { isCalendarDay } from '@/lib/finance/calendar-day'

/**
 * "Left to spend this week": a rolling share of what is left of this month's
 * flexible budget (the "guilt-free" spending). Pure, pinned by
 * tests/unit/weekly-allowance.spec.ts; lib/finance/weekly-allowance-load.ts
 * feeds it from the database.
 *
 * Dates are calendar days (YYYY-MM-DD) in the user's time zone
 * (Settings › Profile). Transactions carry a plain date, so they compare as
 * strings.
 *
 * - Flexible available: the Budget screen's Spending lines (category and
 *   group) that are not non-monthly, budget + rollover in.
 * - Spent this month: flexible spending from the 1st to today, pending rows
 *   included, refunds reducing it (the Budget screen's signed sums). A refund
 *   gives money back to the month, so it lifts every remaining day, not only
 *   this week's.
 * - Remaining: flexible available − spent this month.
 * - Per day: remaining ÷ days left in the month, today included.
 * - Week: the days of this Monday–Sunday week that fall inside this month, so
 *   a week that spans two months ends on the last day and a new one starts on
 *   the 1st against the new month's budget.
 * - Left this week: per day × days left in the week, today included. On the
 *   1st of a 30-day month that starts on a Monday it is 7 × budget ÷ 30; in
 *   the month's last week it is all that remains. Recomputed every day, so
 *   spending today moves the whole rest of the month, like a rolling average.
 * - Over: remaining below zero; left is then the (negative) month overspend.
 *
 * Fixed, Build, Goals, non-monthly, income, transfer and investment categories
 * never count: the caller passes flexible figures only.
 */

const DAY_MS = 86_400_000

const round2 = (n: number) => Math.round(n * 100) / 100

const toUtc = (day: string) => Date.parse(`${day}T00:00:00.000Z`)
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** `day` shifted by `delta` calendar days. */
export function addDays(day: string, delta: number): string {
  return fromUtc(toUtc(day) + delta * DAY_MS)
}

/** Whole days from `a` to `b` (b − a). */
function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS)
}

/** The calendar day (YYYY-MM-DD) at `date` in `timeZone`. */
export function dayInZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

export interface WeekWindow {
  /** The day the figures are for. */
  today: string
  /** 'YYYY-MM' of today. */
  month: string
  monthStart: string
  monthEnd: string
  /** Monday and Sunday of today's week, either may be in another month. */
  weekStart: string
  weekEnd: string
  /** The part of the week inside this month. */
  windowStart: string
  windowEnd: string
  /** The day the next window starts: the next Monday, or the 1st of next month. */
  resetsOn: string
  daysInWindow: number
  /** today to monthEnd, inclusive. */
  daysLeftInMonth: number
  /** today to windowEnd, inclusive (at least 1). */
  daysLeftInWeek: number
}

export function weekWindow(today: string): WeekWindow {
  if (!isCalendarDay(today)) throw new Error('Invalid day')
  const d = new Date(toUtc(today))
  // getUTCDay: Sunday 0 … Saturday 6; Monday-based offset.
  const offset = (d.getUTCDay() + 6) % 7
  const weekStart = addDays(today, -offset)
  const weekEnd = addDays(weekStart, 6)
  const month = today.slice(0, 7)
  const monthStart = `${month}-01`
  const monthEnd = fromUtc(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))
  const windowStart = weekStart < monthStart ? monthStart : weekStart
  const windowEnd = weekEnd > monthEnd ? monthEnd : weekEnd
  return {
    today,
    month,
    monthStart,
    monthEnd,
    weekStart,
    weekEnd,
    windowStart,
    windowEnd,
    resetsOn: addDays(windowEnd, 1),
    daysInWindow: daysBetween(windowStart, windowEnd) + 1,
    daysLeftInMonth: daysBetween(today, monthEnd) + 1,
    daysLeftInWeek: daysBetween(today, windowEnd) + 1,
  }
}

/** A flexible-spending row: its plain date and signed amount (money out negative). */
export interface FlexibleRow {
  date: string
  amount: number
}

/**
 * Spent (money out positive, refunds reducing it) this month and inside this
 * week's window, both up to today. Rows outside this month, or after today,
 * are ignored.
 */
export function splitSpent(
  rows: FlexibleRow[],
  w: Pick<WeekWindow, 'monthStart' | 'windowStart' | 'today'>
): { spentThisMonth: number; spentThisWeek: number } {
  let month = 0
  let week = 0
  for (const r of rows) {
    if (r.date < w.monthStart || r.date > w.today) continue
    month -= r.amount
    if (r.date >= w.windowStart) week -= r.amount
  }
  return { spentThisMonth: round2(month), spentThisWeek: round2(week) }
}

export interface WeeklyAllowanceInput {
  today: string
  /** This month's flexible budget (allowanceTotals, stored lines only). */
  flexibleBudget: number
  /** The same lines' rollover in. */
  flexibleRolloverIn: number
  spentThisMonth: number
  spentThisWeek: number
}

export interface WeeklyAllowance extends WeekWindow {
  /** 'no-budget' when the month has no flexible budget; the figures are then 0. */
  status: 'ok' | 'no-budget'
  /** Budget + rollover in. */
  flexibleAvailable: number
  spentThisMonth: number
  /** flexibleAvailable − spentThisMonth; negative when over. */
  remainingThisMonth: number
  /** Shown for context; already inside spentThisMonth. */
  spentThisWeek: number
  /** remainingThisMonth ÷ daysLeftInMonth, 0 when nothing is left. */
  perDay: number
  /** perDay × daysLeftInWeek; when over, the (negative) month overspend. */
  left: number
  /** True when this month's flexible spending passed the flexible budget. */
  over: boolean
}

export function weeklyAllowance(input: WeeklyAllowanceInput): WeeklyAllowance {
  const w = weekWindow(input.today)
  const flexibleAvailable = round2(input.flexibleBudget + input.flexibleRolloverIn)
  const spentThisMonth = round2(input.spentThisMonth)
  const spentThisWeek = round2(input.spentThisWeek)

  if (!(input.flexibleBudget > 0)) {
    return {
      ...w,
      status: 'no-budget',
      flexibleAvailable,
      spentThisMonth,
      remainingThisMonth: 0,
      spentThisWeek,
      perDay: 0,
      left: 0,
      over: false,
    }
  }

  const remainingThisMonth = round2(flexibleAvailable - spentThisMonth)
  const over = remainingThisMonth < 0
  return {
    ...w,
    status: 'ok',
    flexibleAvailable,
    spentThisMonth,
    remainingThisMonth,
    spentThisWeek,
    perDay: over ? 0 : round2(remainingThisMonth / w.daysLeftInMonth),
    left: over
      ? remainingThisMonth
      : round2((remainingThisMonth * w.daysLeftInWeek) / w.daysLeftInMonth),
    over,
  }
}
