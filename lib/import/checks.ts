import { Prisma } from '@prisma/client'
import type { CibcStatement } from './parsers/cibc-chequing-pdf'
import type { ParsedRow } from './parsers/types'
import { wealthsimpleStatementCloses } from './parsers/wealthsimple'
import { donateCategories } from './pipeline'

/** Import checks. Pure: callers load the data. */

const ZERO = new Prisma.Decimal(0)
const sum = (rows: readonly { amount: Prisma.Decimal }[]) =>
  rows.reduce((s, r) => s.plus(r.amount), ZERO)

export interface CibcMonthCheck {
  filename: string
  periodStart: string
  periodEnd: string
  statementRows: number
  csvRows: number
  csvWithdrawals: Prisma.Decimal
  csvDeposits: Prisma.Decimal
  withdrawals: Prisma.Decimal
  deposits: Prisma.Decimal
  /** Opening balance equals the previous statement's closing balance. */
  chainsFromPrevious: boolean | null
  ok: boolean
}

/**
 * Each statement month: the CSV rows dated inside the period must sum to the
 * statement's deposits and withdrawals and match its row count, and each
 * statement must open where the previous one closed.
 */
export function reconcileCibcStatements(
  statements: readonly { filename: string; statement: CibcStatement }[],
  csvRows: readonly ParsedRow[]
): CibcMonthCheck[] {
  const sorted = [...statements].sort((a, b) =>
    a.statement.periodStart.localeCompare(b.statement.periodStart)
  )
  return sorted.map(({ filename, statement: s }, i) => {
    const rows = csvRows.filter((r) => r.date >= s.periodStart && r.date <= s.periodEnd)
    const csvWithdrawals = sum(rows.filter((r) => r.amount.isNegative())).abs()
    const csvDeposits = sum(rows.filter((r) => !r.amount.isNegative()))
    const prev = sorted[i - 1]?.statement
    const chainsFromPrevious = prev ? prev.closingBalance.equals(s.openingBalance) : null
    const ok =
      csvWithdrawals.equals(s.withdrawals) &&
      csvDeposits.equals(s.deposits) &&
      rows.length === s.rows.length &&
      chainsFromPrevious !== false
    return {
      filename,
      periodStart: s.periodStart,
      periodEnd: s.periodEnd,
      statementRows: s.rows.length,
      csvRows: rows.length,
      csvWithdrawals,
      csvDeposits,
      withdrawals: s.withdrawals,
      deposits: s.deposits,
      chainsFromPrevious,
      ok,
    }
  })
}

export interface StatementFile {
  accountNumber: string
  displayName: string
  month: string // YYYY-MM
  rows: ParsedRow[]
}

export interface ChainBreak {
  from: string // month
  to: string
  closing: Prisma.Decimal
  opening: Prisma.Decimal
}

export interface WealthsimpleChain {
  accountNumber: string
  displayName: string
  files: number
  firstMonth: string
  lastMonth: string
  notClosing: string[]
  /** Months between first and last with no file (no activity if the balances chain across). */
  missingMonths: string[]
  breaks: ChainBreak[]
  ok: boolean
}

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

const opening = (rows: ParsedRow[]) => rows[0]!.runningBalance!.minus(rows[0]!.amount)
const closing = (rows: ParsedRow[]) => rows[rows.length - 1]!.runningBalance!

/**
 * Per Wealthsimple account: every file closes (opening plus rows equals the
 * last balance) and each file opens at the previous file's closing balance.
 */
export function chainWealthsimple(files: readonly StatementFile[]): WealthsimpleChain[] {
  const byAccount = new Map<string, StatementFile[]>()
  for (const f of files)
    byAccount.set(f.accountNumber, [...(byAccount.get(f.accountNumber) ?? []), f])
  return [...byAccount.entries()].map(([accountNumber, list]) => {
    const sorted = [...list].sort((a, b) => a.month.localeCompare(b.month))
    const withRows = sorted.filter((f) => f.rows.length > 0)
    const notClosing = sorted
      .filter((f) => !wealthsimpleStatementCloses(f.rows))
      .map((f) => f.month)
    const months = new Set(sorted.map((f) => f.month))
    const missingMonths: string[] = []
    const first = sorted[0]!.month
    const last = sorted[sorted.length - 1]!.month
    for (let m = first; m < last; m = nextMonth(m)) if (!months.has(m)) missingMonths.push(m)
    const breaks: ChainBreak[] = []
    for (let i = 1; i < withRows.length; i++) {
      const prev = withRows[i - 1]!
      const cur = withRows[i]!
      if (!closing(prev.rows).equals(opening(cur.rows))) {
        breaks.push({
          from: prev.month,
          to: cur.month,
          closing: closing(prev.rows),
          opening: opening(cur.rows),
        })
      }
    }
    return {
      accountNumber,
      displayName: sorted[0]!.displayName,
      files: sorted.length,
      firstMonth: first,
      lastMonth: last,
      notClosing,
      missingMonths,
      breaks,
      ok: notClosing.length === 0 && breaks.length === 0,
    }
  })
}

export interface FidelityRow {
  date: string
  amount: Prisma.Decimal
  description: string
  ours: string | null
  theirs: string | null
}

export interface FidelityMonth {
  month: string
  ours: Prisma.Decimal
  theirs: Prisma.Decimal
  /** Rows counted as expense on one side only. */
  differences: FidelityRow[]
}

export interface FidelityInput {
  date: string
  amount: Prisma.Decimal
  description: string
  externalId?: string | null
  category: string | null
  isExpense: boolean
}

/**
 * Monthly expense totals, ours against Monarch's, matched row by row on the
 * Monarch id. A row whose expense status differs is listed.
 */
export function compareExpenseMonths(
  ours: readonly FidelityInput[],
  theirs: readonly FidelityInput[],
  months: readonly string[]
): FidelityMonth[] {
  return months.map((month) => {
    const o = ours.filter((r) => r.date.startsWith(month))
    const t = theirs.filter((r) => r.date.startsWith(month))
    const oById = new Map(o.map((r) => [r.externalId ?? '', r]))
    const tById = new Map(t.map((r) => [r.externalId ?? '', r]))
    const differences: FidelityRow[] = []
    for (const r of t) {
      const mine = oById.get(r.externalId ?? '')
      if ((mine?.isExpense ?? false) !== r.isExpense) {
        differences.push({
          date: r.date,
          amount: r.amount,
          description: r.description,
          ours: mine ? mine.category : '(not imported)',
          theirs: r.category,
        })
      }
    }
    for (const r of o) {
      if (!tById.has(r.externalId ?? '') && r.isExpense) {
        differences.push({
          date: r.date,
          amount: r.amount,
          description: r.description,
          ours: r.category,
          theirs: '(not in Monarch)',
        })
      }
    }
    return {
      month,
      ours: sum(o.filter((r) => r.isExpense)),
      theirs: sum(t.filter((r) => r.isExpense)),
      differences,
    }
  })
}

/**
 * Gives our rows from a bank export (Amex) the Monarch id of the Monarch row
 * they match, so `compareExpenseMonths` can pair them. Rows pair one for one
 * on the same amount within `maxDays`, as category donors do at staging
 * (donateCategories). An unmatched row keeps its own id and shows as a
 * difference.
 */
export function alignToMonarchIds(
  ours: readonly FidelityInput[],
  theirs: readonly FidelityInput[],
  maxDays = 2
): FidelityInput[] {
  const pairable = (r: FidelityInput) => ({ accountId: '', date: r.date, amount: r.amount })
  const matches = donateCategories(ours.map(pairable), theirs.map(pairable), maxDays)
  return ours.map((r, i) => {
    const m = matches[i]
    return m === null || m === undefined ? r : { ...r, externalId: theirs[m]!.externalId ?? null }
  })
}

/**
 * Accounts whose earlier history the new staged batches would not replace:
 * they have rows to delete and none staged (a missing or partial export).
 * Replacing the ledger then would erase that history.
 */
export function uncoveredAccounts(previous: Iterable<string>, staged: Iterable<string>): string[] {
  const now = new Set(staged)
  return [...new Set(previous)].filter((id) => !now.has(id)).sort()
}

export interface AccountDay {
  accountId: string
  /** YYYY-MM-DD */
  date: string
}

/** Two sources can date the same row a few days apart; that is not a gap. */
const GAP_SLACK_DAYS = 5

/**
 * Months the staged rows cover less fully than the rows they would replace,
 * per account: an earlier row falls before the first staged row, after the
 * last, or in a month with none (a missing file). Days after `until` are meant
 * to go. An account with no staged rows at all is uncoveredAccounts' case.
 */
export function coverageGaps(
  previous: readonly AccountDay[],
  staged: readonly AccountDay[],
  until?: string
): { accountId: string; months: string[] }[] {
  const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000
  const stagedDays = new Map<string, { days: number[]; months: Set<string> }>()
  for (const { accountId, date } of staged) {
    const s = stagedDays.get(accountId) ?? { days: [], months: new Set<string>() }
    s.days.push(dayNumber(date))
    s.months.add(date.slice(0, 7))
    stagedDays.set(accountId, s)
  }
  const lost = new Map<string, Set<string>>()
  for (const { accountId, date } of previous) {
    const now = stagedDays.get(accountId)
    if (!now || (until && date > until)) continue
    const day = dayNumber(date)
    const near = now.days.some((d) => Math.abs(d - day) <= GAP_SLACK_DAYS)
    const inside = now.days.some((d) => d <= day) && now.days.some((d) => d >= day)
    if (near || (inside && now.months.has(date.slice(0, 7)))) continue
    lost.set(accountId, (lost.get(accountId) ?? new Set()).add(date.slice(0, 7)))
  }
  return [...lost]
    .map(([accountId, months]) => ({ accountId, months: [...months].sort() }))
    .sort((a, b) => a.accountId.localeCompare(b.accountId))
}

/** Every YYYY-MM from `from` to `to`, inclusive. */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = []
  for (let m = from; m <= to; m = nextMonth(m)) out.push(m)
  return out
}
