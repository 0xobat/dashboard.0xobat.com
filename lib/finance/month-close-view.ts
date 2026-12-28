/**
 * The month close as the review walkthrough shows it. Client-safe: only types
 * come from month-close.ts, which pulls in server-only import code, so the
 * Balances step can use these in the browser.
 * Pinned by tests/unit/month-close.spec.ts.
 */

import type { Blocker, CloseBalance } from './month-close'

/** The first month the review list offers. */
export const FIRST_REVIEW_MONTH = '2025-01'

/** Whether a month can be reviewed at all: a real month from the first one on that has ended. */
export function isReviewableMonth(month: string, currentMonth: string): boolean {
  return (
    /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= FIRST_REVIEW_MONTH && month < currentMonth
  )
}

/** 'YYYY-MM-DD' to "Dec 1". */
function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

/** Where a close balance came from, in a few words for the Balances step. */
export function closeBalanceNote(b: CloseBalance): string {
  if (b.method === 'daily' && b.fromDay) return `Balance on ${shortDay(b.fromDay)}`
  if (b.method === 'latest' && b.fromDay) return `Latest balance, ${shortDay(b.fromDay)}`
  if (b.method === 'latest') return 'Latest balance'
  return b.manual ? 'Entered by hand' : 'Saved balance'
}

/**
 * The blockers that stop "Mark as reviewed", matching markReviewed: a
 * reviewed month that keeps its saved figures does not run the close, so
 * nothing blocks it; marking for the first time or recalculating does.
 */
export function markBlockers(
  blockers: Blocker[],
  review: { reviewed: boolean; saved: boolean; recalculate: boolean }
): Blocker[] {
  const keep = review.reviewed && review.saved && !review.recalculate
  return keep ? [] : blockers
}
