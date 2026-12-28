/**
 * When month-end balances can be edited by hand. A month locks once its
 * monthly review is marked reviewed: the review saved its figures, so the
 * balances behind them must not drift. Reopening the review unlocks it.
 * Months that have not started yet cannot hold a month-end balance.
 * Pure, pinned by tests/unit/snapshot-months.spec.ts.
 */

import type { AccountType } from '@prisma/client'
import { isOpenInMonth, plaidBalanceForAccount } from './account-types'

const MONTH_RE = /^\d{4}-\d{2}$/

export type BalanceLock = 'invalid' | 'future' | 'reviewed' | null

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** Why a month's balances cannot be edited, or null when they can. */
export function balanceLock(month: string, currentMonth: string, reviewed: boolean): BalanceLock {
  if (!MONTH_RE.test(month) || !MONTH_RE.test(currentMonth)) return 'invalid'
  if (month > currentMonth) return 'future'
  // The current month is never locked, even if a review row says otherwise
  // (for example one saved across a time-zone boundary).
  if (month === currentMonth) return null
  if (reviewed) return 'reviewed'
  return null
}

/**
 * Today's Plaid balances describe only this month, or the one that just
 * closed. Auto-filling any older month from them would rewrite history.
 */
export function isPlaidFillableMonth(month: string, currentMonth: string): boolean {
  return month === currentMonth || month === previousMonth(currentMonth)
}

/**
 * Where the editor's starting values come from. Saved snapshots win. With
 * none, only this month (while editable) pre-fills from today's Plaid
 * balances. The month that just ended starts blank: closing it (the monthly
 * review) fills its linked accounts from the daily balances nearest its end.
 * Older months start blank too, so today's balances never land in history.
 */
export function balancePrefill(
  month: string,
  currentMonth: string,
  editable: boolean,
  hasSaved: boolean
): 'saved' | 'plaid' | 'blank' {
  if (hasSaved) return 'saved'
  if (editable && month === currentMonth) return 'plaid'
  return 'blank'
}

/**
 * Accounts whose saved, non-zero balance for the month would become zero.
 * The editor asks before saving these, since a zero is usually a slip.
 */
export function zeroedBalances(
  saved: Record<string, number>,
  next: Record<string, number>
): string[] {
  return Object.keys(next).filter((id) => next[id] === 0 && (saved[id] ?? 0) !== 0)
}

/** The calendar month (YYYY-MM) at `date` in `timeZone`, the user's (lib/finance/time-zone.ts). */
export function monthInZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date)
  const y = parts.find((p) => p.type === 'year')?.value
  const m = parts.find((p) => p.type === 'month')?.value
  return `${y}-${m}`
}

/**
 * An account's Plaid pre-fill in the app's convention (liabilities stored as
 * the amount owed): each linked Plaid balance, summed. Null when nothing linked
 * has a usable balance, so the box starts empty instead of showing $0.
 */
export function plaidPrefillBalance(
  accountType: AccountType,
  linked: { type?: string | null; balanceCurrent?: unknown }[]
): number | null {
  const values = linked
    .filter((pa) => pa.balanceCurrent != null)
    .map((pa) => plaidBalanceForAccount(accountType, pa.type, Number(pa.balanceCurrent)))
    .filter(Number.isFinite)
  if (values.length === 0) return null
  // Round to cents so float sums never show as 0.30000000000000004.
  return Math.round(values.reduce((s, b) => s + b, 0) * 100) / 100
}

/**
 * Whether a balance box may hold this text while typing: digits, at most one
 * point, and an optional leading minus (an overdrawn chequing account).
 * Partial entries such as "-" or "." are allowed here and rejected on save.
 */
export function isBalanceDraft(value: string): boolean {
  return /^-?\d*\.?\d*$/.test(value)
}

/**
 * The number a balance box holds: '' is empty (null), a complete number
 * parses, and anything else (a lone "-" or ".", letters, two points) is
 * 'invalid' so it is never saved as $0 by accident.
 */
export function parseBalanceInput(value: string): number | null | 'invalid' {
  const v = value.trim()
  if (v === '') return null
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(v)) return 'invalid'
  const n = Number(v)
  if (!Number.isFinite(n)) return 'invalid'
  // "-0" is just zero.
  return n === 0 ? 0 : n
}

/**
 * The sign button's change to a balance box: adds or removes the leading
 * minus and leaves the digits alone, so '' becomes '-' and '-12' becomes '12'.
 */
export function flipBalanceSign(value: string): string {
  return value.startsWith('-') ? value.slice(1) : `-${value}`
}

/**
 * Month-end snapshots grouped by month, newest first, keeping the latest
 * `months` months whole (all of them when omitted). A closed account's
 * snapshots after the month it closed count nowhere.
 */
export function groupSnapshotMonths<
  T extends { month: string; account: { closedAt: Date | string | null } },
>(snapshots: T[], months?: number): [string, T[]][] {
  const byMonth = new Map<string, T[]>()
  for (const s of snapshots) {
    if (!isOpenInMonth(s.account.closedAt, s.month)) continue
    const list = byMonth.get(s.month)
    if (list) list.push(s)
    else byMonth.set(s.month, [s])
  }
  const sorted = [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  return months === undefined ? sorted : sorted.slice(0, Math.max(0, months))
}

/**
 * Accounts with no snapshot for `month`, each at its last earlier one: what a
 * month-end that is only partly entered still leaves out. Only accounts that
 * count today (active, and open in that month).
 */
export function earlierSnapshots<
  T extends {
    accountId: string
    month: string
    account: { isActive: boolean; closedAt: Date | string | null }
  },
>(snapshots: readonly T[], month: string): T[] {
  const entered = new Set<string>()
  const latest = new Map<string, T>()
  for (const s of snapshots) {
    if (s.month === month) entered.add(s.accountId)
    if (s.month >= month || !s.account.isActive || !isOpenInMonth(s.account.closedAt, month))
      continue
    const seen = latest.get(s.accountId)
    if (!seen || s.month > seen.month) latest.set(s.accountId, s)
  }
  return [...latest.values()].filter((s) => !entered.has(s.accountId))
}
