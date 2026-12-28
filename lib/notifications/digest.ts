/**
 * Daily notification digest (spec section 11). Pure: the cron route
 * loads the inputs, this decides what to send, and the route records each
 * notification's `key` in NotificationLog before sending it.
 *
 * Every date is a UTC calendar day, the same convention as the rest of the
 * finance code (`date` columns are bare @db.Date read at UTC midnight).
 *
 * Dedupe: a key is `<kind>:<subject>:<YYYY-MM-DD sent>`. The subject is what
 * the quiet window applies to (one connection, one month, the whole queue), so
 * a kind is skipped while the log holds a key with the same `<kind>:<subject>:`
 * prefix sent less than its window ago. The date suffix keeps keys unique per
 * user, which also stops two runs on the same day from both sending.
 */

import { connectionState } from '@/lib/plaid/item-status'

export type NotificationKind = 'bills' | 'reconnect' | 'review' | 'month_review'

export interface DigestNotification {
  kind: NotificationKind
  key: string
  title: string
  body: string
  url: string
}

export interface DigestBill {
  name: string
  /** Signed: money out negative. */
  amount: number
  expectedDate: Date
  paid: boolean
}

export interface DigestItem {
  id: string
  institutionName: string | null
  status: string
  /** Older rows carry a login code under ERROR; connectionState reads both. */
  errorCode?: string | null
}

export interface NotificationToggles {
  notifyBills: boolean
  notifyReconnect: boolean
  notifyReview: boolean
  notifyMonthReview: boolean
}

export interface LogEntry {
  key: string
  sentAt: Date
}

export interface DigestInput {
  today: Date
  /** Recurring items from `dueThisMonth`, for the month that holds tomorrow. */
  bills: DigestBill[]
  plaidItems: DigestItem[]
  /** Transactions needing a category in reviewMonth(today), the month the alert opens. */
  needsReviewCount: number
  /** Whether last calendar month is marked reviewed. */
  lastMonthReviewed: boolean
  toggles: NotificationToggles
  log: LogEntry[]
  /** Formats a positive amount; defaults to CAD. */
  formatMoney?: (amount: number) => string
}

const DAY = 86_400_000
export const MAX_BILL_NAMES = 3
export const RECONNECT_WINDOW_DAYS = 3
export const REVIEW_WINDOW_DAYS = 1
export const MONTH_REVIEW_WINDOW_DAYS = 2
export const MONTH_REVIEW_LAST_DAY = 7

const dayStart = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const monthLabel = (y: number, m: number) =>
  new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m, 1))
  )

const cad = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' })

/** The month the review alert counts and opens: today's, `YYYY-MM` in UTC. */
export function reviewMonth(today: Date): string {
  return isoDay(dayStart(today)).slice(0, 7)
}

/** True when no key with this prefix was sent fewer than `days` calendar days before today. */
function quiet(log: LogEntry[], prefix: string, today: number, days: number): boolean {
  return !log.some((e) => e.key.startsWith(prefix) && today - dayStart(e.sentAt) < days * DAY)
}

/** "A", "A and B", "A, B and C", "A, B, C and 2 more". */
export function listNames(names: string[], max = MAX_BILL_NAMES): string {
  const shown = names.slice(0, max)
  const rest = names.length - shown.length
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`
  if (shown.length <= 1) return shown.join('')
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

export function buildDigest(input: DigestInput): DigestNotification[] {
  const today = dayStart(input.today)
  const todayIso = isoDay(today)
  const money = input.formatMoney ?? ((n: number) => cad.format(n))
  const out: DigestNotification[] = []

  // Bills due tomorrow: one notification listing up to three names and the total.
  if (input.toggles.notifyBills) {
    const tomorrow = today + DAY
    const due = input.bills.filter(
      (b) => !b.paid && b.amount < 0 && dayStart(b.expectedDate) === tomorrow
    )
    const prefix = `bills:${isoDay(tomorrow)}:`
    if (due.length > 0 && quiet(input.log, prefix, today, 1)) {
      const total = Math.round(due.reduce((s, b) => s - b.amount, 0) * 100) / 100
      out.push({
        kind: 'bills',
        key: prefix + todayIso,
        title: due.length === 1 ? 'A bill is due tomorrow' : `${due.length} bills are due tomorrow`,
        body: `${listNames(due.map((b) => b.name))}, ${money(total)} in total`,
        url: '/recurring',
      })
    }
  }

  // Each connection needing a login, once per item every three days.
  if (input.toggles.notifyReconnect) {
    for (const item of input.plaidItems) {
      // The same rule as Settings, so an older ERROR row with a login code counts.
      if (connectionState(item.status, item.errorCode) !== 'reconnect') continue
      const prefix = `reconnect:${item.id}:`
      if (!quiet(input.log, prefix, today, RECONNECT_WINDOW_DAYS)) continue
      const name = item.institutionName?.trim() || 'A bank'
      out.push({
        kind: 'reconnect',
        key: prefix + todayIso,
        title: `${name} needs you to log in again`,
        body: 'New transactions stop syncing until you reconnect it in Settings.',
        url: '/settings#connections',
      })
    }
  }

  // Review queue, at most once a day.
  if (input.toggles.notifyReview && input.needsReviewCount >= 1) {
    const prefix = 'review:queue:'
    if (quiet(input.log, prefix, today, REVIEW_WINDOW_DAYS)) {
      const n = input.needsReviewCount
      out.push({
        kind: 'review',
        key: prefix + todayIso,
        title: n === 1 ? '1 transaction to review' : `${n} transactions to review`,
        body: 'Give them a category so your reports stay right.',
        // The month the count covers, so the list never opens on other dates.
        url: `/transactions?uncategorized=true&month=${reviewMonth(input.today)}`,
      })
    }
  }

  // Last month's review, from the 1st to the 7th until it is marked reviewed.
  const d = new Date(today)
  if (
    input.toggles.notifyMonthReview &&
    !input.lastMonthReviewed &&
    d.getUTCDate() <= MONTH_REVIEW_LAST_DAY
  ) {
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth() - 1
    const last = new Date(Date.UTC(y, m, 1))
    const month = last.toISOString().slice(0, 7)
    const prefix = `month_review:${month}:`
    if (quiet(input.log, prefix, today, MONTH_REVIEW_WINDOW_DAYS)) {
      out.push({
        kind: 'month_review',
        key: prefix + todayIso,
        title: `${monthLabel(last.getUTCFullYear(), last.getUTCMonth())} is ready to review`,
        body: 'Look over last month and mark it reviewed.',
        url: `/review/${month}`,
      })
    }
  }

  return out
}
