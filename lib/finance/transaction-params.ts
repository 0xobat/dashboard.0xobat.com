import { isCalendarDay } from '@/lib/finance/calendar-day'

/**
 * The filters a /transactions URL asks for. The list reads these on first
 * render and again whenever the URL changes (the top-bar bell links to
 * ?uncategorized=true while the list may already be open). Pure, pinned by
 * tests/unit/transaction-params.spec.ts.
 *
 * Reports cash flow links with `category`, `from` and `to` (inclusive
 * YYYY-MM-DD) and, for uncategorised rows, `direction` (money in or out).
 * The cashflow breakdown links with `categoryId` and `month`. The Home weekly
 * allowance links with `section=flexible` and a `from`/`to` week window.
 */

const MONTH_RE = /^\d{4}-\d{2}$/

export interface TransactionParams {
  month: string
  from: string | undefined
  to: string | undefined
  categoryId: string | undefined
  uncategorizedOnly: boolean
  direction: 'in' | 'out' | undefined
  /** 'FLEXIBLE' keeps the spending the weekly allowance counts only. */
  section: 'FLEXIBLE' | undefined
  /** Changes exactly when one of the values above does. */
  key: string
}

export function readTransactionParams(
  get: (name: string) => string | null,
  currentMonth: string
): TransactionParams {
  const fromRaw = get('from')
  const toRaw = get('to')
  const range =
    fromRaw && toRaw && isCalendarDay(fromRaw) && isCalendarDay(toRaw)
      ? { from: fromRaw, to: toRaw }
      : null
  const monthParam = get('month')
  // A date range opens on the month it ends in.
  const month = range
    ? range.to.slice(0, 7)
    : monthParam && MONTH_RE.test(monthParam)
      ? monthParam
      : currentMonth
  const categoryId = get('categoryId') ?? get('category') ?? undefined
  const uncategorizedOnly = get('uncategorized') === 'true'
  const directionRaw = get('direction')
  const direction = directionRaw === 'in' || directionRaw === 'out' ? directionRaw : undefined
  const section = get('section') === 'flexible' ? ('FLEXIBLE' as const) : undefined
  return {
    month,
    from: range?.from,
    to: range?.to,
    categoryId,
    uncategorizedOnly,
    direction,
    section,
    key: JSON.stringify([
      month,
      range?.from ?? null,
      range?.to ?? null,
      categoryId ?? null,
      uncategorizedOnly,
      direction ?? null,
      section ?? null,
    ]),
  }
}
