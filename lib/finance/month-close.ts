/**
 * Closing a month: each account's month-end balance comes from the daily
 * balances saved on every sync (account_balance_days), in the app's
 * convention (liabilities as the amount owed). A readiness check lists what
 * blocks the close: a connection that needs reconnecting or has not synced
 * since the month ended, and an account with no balance for the month.
 * Pure, pinned by tests/unit/month-close.spec.ts. The loader and the write
 * that use these live in month-close-load.ts.
 */

import { monthEnd } from '../import/net-worth'
import { isPlaidFillableMonth } from './snapshot-months'
import { zoneOffsetMinutes } from './time-zone'

/** A daily row further than this from the month's last day does not count. */
export const MONTH_END_WINDOW_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

export interface MonthEndBalance {
  balance: number
  /** 'daily': a saved daily row near the month end; 'latest': today's balance. */
  method: 'daily' | 'latest'
  /** The day of the daily row used (YYYY-MM-DD), when method is 'daily'. */
  fromDay?: string
}

const round2 = (n: number) => Math.round(n * 100) / 100

function daysApart(a: string, b: string): number {
  return Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS)
}

/**
 * An account's month-end balance: the daily row nearest the month's last day
 * (on either side, ties to the earlier day, at most 7 days away). With none,
 * the current balance, marked 'latest' so the close can say so.
 */
export function monthEndBalance(input: {
  current: number
  dailyRows: { day: string; balance: number }[]
  month: string
}): MonthEndBalance {
  const end = monthEnd(input.month)
  let best: { day: string; balance: number; distance: number } | null = null
  for (const row of input.dailyRows) {
    const distance = daysApart(row.day, end)
    if (distance > MONTH_END_WINDOW_DAYS) continue
    if (!best || distance < best.distance || (distance === best.distance && row.day < best.day)) {
      best = { day: row.day, balance: row.balance, distance }
    }
  }
  if (best) return { balance: round2(best.balance), method: 'daily', fromDay: best.day }
  return { balance: round2(input.current), method: 'latest' }
}

// ============================================================================
// READINESS
// ============================================================================

/** The instant a 'YYYY-MM' month ends: midnight in the user's time zone as the next month starts. */
export function monthEndInstant(month: string, timeZone: string): Date {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const utcMidnight = Date.UTC(y, m, 1)
  // Midnight on the 1st is never inside a DST change (those happen at 2 am).
  const offset = zoneOffsetMinutes(new Date(utcMidnight), timeZone)
  return new Date(utcMidnight - offset * 60_000)
}

/** Plaid item statuses that need the owner to reconnect (as account-status.ts). */
const RECONNECT_STATUSES = new Set(['ERROR', 'REAUTH_REQUIRED'])

export interface Blocker {
  /** reconnect / not-synced: `id` is the Plaid item; manual-missing: the account; rate-missing: the currency. */
  kind: 'reconnect' | 'not-synced' | 'manual-missing' | 'rate-missing'
  id: string
  name: string
}

export interface CloseItem {
  id: string
  institutionName: string | null
  status: string
  lastSyncedAt: Date | null
}

export interface CloseManual {
  accountId: string
  name: string
  hasValue: boolean
}

/**
 * What stops a month from closing: a connection that needs reconnecting, a
 * connection whose last sync is before the month ended (its data may be
 * missing the month's last days), a connection whose balances have not
 * refreshed since the month ended (`staleItemIds`: the transactions half of
 * a sync can succeed while the balances half fails), and an account with no
 * balance for the month. Connections first, then accounts.
 */
export function closeBlockers(
  items: CloseItem[],
  manual: CloseManual[],
  monthEnd: Date,
  staleItemIds: ReadonlySet<string> = new Set(),
  /** A reviewed month keeps its saved balances, so no connection blocks recalculating it. */
  reviewed = false
): Blocker[] {
  if (reviewed) return []
  const reconnect: Blocker[] = []
  const notSynced: Blocker[] = []
  for (const item of items) {
    const name = item.institutionName?.trim() || 'Bank'
    if (RECONNECT_STATUSES.has(item.status)) {
      reconnect.push({ kind: 'reconnect', id: item.id, name })
    } else if (
      !item.lastSyncedAt ||
      item.lastSyncedAt.getTime() < monthEnd.getTime() ||
      staleItemIds.has(item.id)
    ) {
      notSynced.push({ kind: 'not-synced', id: item.id, name })
    }
  }
  const missing: Blocker[] = manual
    .filter((m) => !m.hasValue)
    .map((m) => ({ kind: 'manual-missing', id: m.accountId, name: m.name }))
  return [...reconnect, ...notSynced, ...missing]
}

function blockerSentence(b: Blocker): string {
  if (b.kind === 'reconnect') return `Reconnect ${b.name}.`
  if (b.kind === 'not-synced') return `Sync ${b.name}: it has not synced since the month ended.`
  if (b.kind === 'rate-missing')
    return `Wait for the ${b.name} exchange rate for this month: it has not loaded yet.`
  return `Enter a month-end balance for ${b.name}.`
}

/** markReviewed's refusal while anything blocks the close. Carries the list. */
export class MonthCloseBlockedError extends Error {
  readonly blockers: Blocker[]
  constructor(blockers: Blocker[]) {
    super(['This month cannot close yet.', ...blockers.map(blockerSentence)].join(' '))
    this.name = 'MonthCloseBlockedError'
    this.blockers = blockers
  }
}

// ============================================================================
// CLOSE BALANCES
// ============================================================================

export interface CloseAccountInput {
  accountId: string
  name: string
  /** Has an active Plaid link. */
  linked: boolean
  /** Today's Plaid balance in the app's convention, or null without one. */
  current: number | null
  /** Day (YYYY-MM-DD) of that balance, in the user's time zone. */
  latestDay: string
  /** When that balance was last fetched from Plaid, or null if never. */
  balanceAt: Date | null
  dailyRows: { day: string; balance: number }[]
  /** The month's saved snapshot, or null. */
  saved: number | null
  /** The saved snapshot is a hand correction (isHandCorrection): the close keeps it. */
  savedByHand: boolean
}

export interface CloseBalance {
  accountId: string
  name: string
  balance: number
  /** 'saved': the month's saved snapshot (manual accounts, older months, reviewed months). */
  method: 'daily' | 'latest' | 'saved'
  /** The day the balance is from, for 'daily' and 'latest'. */
  fromDay?: string
  manual: boolean
}

export interface CloseWrite {
  accountId: string
  balance: number
  notes: string
}

/**
 * Snapshot rows as they would read once the close's `writes` are saved, for
 * `month` only: a written account's row takes the new balance and note, and
 * an account with no row yet gets one from `create` (null skips it). Lets the
 * preview show what "Mark as reviewed" saves without writing anything.
 */
export function overlayCloseWrites<R extends { accountId: string; month: string }>(
  rows: R[],
  writes: CloseWrite[],
  month: string,
  apply: (row: R, write: CloseWrite) => R,
  create: (write: CloseWrite) => R | null
): R[] {
  if (writes.length === 0) return rows
  const byAccount = new Map(writes.map((w) => [w.accountId, w]))
  const seen = new Set<string>()
  const out = rows.map((row) => {
    const w = row.month === month ? byAccount.get(row.accountId) : undefined
    if (!w) return row
    seen.add(row.accountId)
    return apply(row, w)
  })
  for (const w of writes) {
    if (seen.has(w.accountId)) continue
    const row = create(w)
    if (row) out.push(row)
  }
  return out
}

/** The snapshot note a close writes: how the balance was taken, and the day. */
export function closeNote(b: { method: 'daily' | 'latest'; fromDay?: string }): string {
  return b.method === 'daily'
    ? `Month close: Plaid balance on ${b.fromDay}`
    : `Month close: latest Plaid balance, ${b.fromDay}`
}

/** The note an earlier Plaid auto-fill left on its snapshots: Plaid-derived, not typed. */
const AUTO_POPULATED_NOTE = 'Auto-populated from Plaid'

/**
 * Whether a saved snapshot is the owner's correction of a month-end balance:
 * saved once the month had ended (a balance saved during the month cannot be
 * its month-end figure, e.g. the editor's Plaid pre-fill saved mid-month),
 * and not written by a close or the Plaid auto-fill. The close never
 * overwrites one. The balance editor rewrites a snapshot only when its
 * balance changes, and then clears the close note, so re-saving the editor
 * unchanged keeps a close-written snapshot as one.
 */
export function isHandCorrection(
  snapshot: { notes: string | null; updatedAt: Date },
  monthEnd: Date
): boolean {
  const notes = snapshot.notes ?? ''
  if (notes.startsWith('Month close:') || notes === AUTO_POPULATED_NOTE) return false
  return snapshot.updatedAt.getTime() >= monthEnd.getTime()
}

/**
 * Each account's balance for the close, and the snapshots to write.
 *
 * - Reviewed month: its saved snapshots as they are; nothing is written or asked for.
 * - Linked account with a hand correction (savedByHand): kept as saved.
 * - Linked account: the daily row nearest the month end (monthEndBalance). The
 *   latest balance stands in only for the month that just ended
 *   (isPlaidFillableMonth), and only when it was fetched after the month
 *   ended; an older balance makes the account `stale` (its connection must
 *   sync) and it shows its saved snapshot, if any. An older month keeps its
 *   saved snapshot, and without one the account needs a value.
 *   Plaid-derived balances are written.
 * - Manual account: its saved snapshot, else it needs a value. Never written.
 */
export function planCloseBalances(input: {
  month: string
  currentMonth: string
  reviewed: boolean
  /** The user's time zone: the month ends at its midnight. */
  timeZone: string
  accounts: CloseAccountInput[]
}): {
  balances: CloseBalance[]
  writes: CloseWrite[]
  needsValue: CloseManual[]
  /** Linked accounts whose latest balance is from before the month ended. */
  stale: string[]
} {
  const balances: CloseBalance[] = []
  const writes: CloseWrite[] = []
  const needsValue: CloseManual[] = []
  const stale: string[] = []
  const fillable = isPlaidFillableMonth(input.month, input.currentMonth)
  const end = monthEndInstant(input.month, input.timeZone).getTime()

  for (const a of input.accounts) {
    const saved: CloseBalance | null =
      a.saved === null
        ? null
        : {
            accountId: a.accountId,
            name: a.name,
            balance: round2(a.saved),
            method: 'saved',
            manual: !a.linked,
          }

    if (input.reviewed) {
      if (saved) balances.push(saved)
      continue
    }

    if (a.linked && !(saved && a.savedByHand)) {
      const fromPlaid = monthEndBalance({
        current: a.current ?? 0,
        dailyRows: a.dailyRows,
        month: input.month,
      })
      const hasLatest = fillable && a.current !== null && Number.isFinite(a.current)
      const fresh = a.balanceAt !== null && a.balanceAt.getTime() >= end
      if (fromPlaid.method === 'latest' && hasLatest && !fresh) {
        stale.push(a.accountId)
        if (saved) balances.push(saved)
        continue
      }
      if (fromPlaid.method === 'daily' || hasLatest) {
        const fromDay = fromPlaid.fromDay ?? a.latestDay
        balances.push({
          accountId: a.accountId,
          name: a.name,
          balance: fromPlaid.balance,
          method: fromPlaid.method,
          fromDay,
          manual: false,
        })
        writes.push({
          accountId: a.accountId,
          balance: fromPlaid.balance,
          notes: closeNote({ method: fromPlaid.method, fromDay }),
        })
        continue
      }
    }

    if (saved) balances.push(saved)
    else needsValue.push({ accountId: a.accountId, name: a.name, hasValue: false })
  }
  return { balances, writes, needsValue, stale }
}
