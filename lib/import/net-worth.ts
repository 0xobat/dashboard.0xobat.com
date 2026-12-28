import { Prisma } from '@prisma/client'
import type { CibcStatement } from './parsers/cibc-chequing-pdf'
import type { ParsedRow } from './parsers/types'
import {
  pickStatementValue,
  type WealthsimpleStatementKind,
  type WealthsimpleStatementValue,
} from './parsers/wealthsimple-pdf'

/**
 * Month-end balances from statements, for the proposed net worth history.
 *
 * A balance series is an ordered list of (date, balance after that date's
 * activity) points plus the span the statements cover. The month-end balance
 * is the last point on or before the month's last day, and only inside the
 * span: outside it nothing is known.
 */

export interface BalancePoint {
  date: string // YYYY-MM-DD
  balance: Prisma.Decimal
}

export interface BalanceSeries {
  from: string // first day covered, YYYY-MM-DD
  to: string // last day covered, YYYY-MM-DD
  points: BalancePoint[]
}

export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** Month-end balance for each month the series covers; months it cannot answer are absent. */
export function monthEndBalances(
  series: BalanceSeries,
  months: readonly string[]
): Map<string, Prisma.Decimal> {
  const out = new Map<string, Prisma.Decimal>()
  for (const month of months) {
    const end = monthEnd(month)
    if (end < series.from || end > series.to) continue
    let found: Prisma.Decimal | undefined
    for (const p of series.points) if (p.date <= end) found = p.balance
    if (found) out.set(month, found)
  }
  return out
}

export interface StatementMonth {
  month: string // YYYY-MM, the statement's calendar month
  rows: readonly ParsedRow[] // file order, each with runningBalance
}

/**
 * One Wealthsimple account's monthly statements. Each file's closing balance
 * (its last row's running balance, in file order) is the balance at the end of
 * its month. Wealthsimple only issues a statement for a month with activity,
 * so between statements, and after the last one up to `coveredTo` (the last
 * day the whole export reaches), the balance is unchanged. Before the first
 * statement the account held its opening balance; a zero opening means it did
 * not exist yet, so those months stay unknown.
 */
export function wealthsimpleSeries(
  files: readonly StatementMonth[],
  coveredFrom: string,
  coveredTo: string
): BalanceSeries {
  const sorted = [...files]
    .filter((f) => f.rows.length > 0)
    .sort((a, b) => (a.month < b.month ? -1 : 1))
  const points: BalancePoint[] = []
  const first = sorted[0]?.rows[0]
  if (first?.runningBalance) {
    const opening = first.runningBalance.minus(first.amount)
    if (!opening.isZero()) points.push({ date: coveredFrom, balance: opening })
  }
  for (const f of sorted) {
    const last = f.rows[f.rows.length - 1]!
    if (!last.runningBalance) throw new Error(`Statement ${f.month} has a row without a balance`)
    points.push({ date: monthEnd(f.month), balance: last.runningBalance })
  }
  return { from: coveredFrom, to: coveredTo, points }
}

/** CIBC chequing PDF statements: opening, every row's running balance, closing. */
export function cibcSeries(statements: readonly CibcStatement[]): BalanceSeries | null {
  const sorted = [...statements].sort((a, b) => (a.periodStart < b.periodStart ? -1 : 1))
  if (sorted.length === 0) return null
  const points: BalancePoint[] = []
  for (const s of sorted) {
    points.push({ date: dayBefore(s.periodStart), balance: s.openingBalance })
    for (const r of s.rows)
      if (r.runningBalance) points.push({ date: r.date, balance: r.runningBalance })
    points.push({ date: s.periodEnd, balance: s.closingBalance })
  }
  return {
    from: dayBefore(sorted[0]!.periodStart),
    to: sorted[sorted.length - 1]!.periodEnd,
    points,
  }
}

/** Several statement series for one account add up, but only for months every one answers. */
export function sumBalances(
  parts: readonly Map<string, Prisma.Decimal>[],
  months: readonly string[]
): Map<string, Prisma.Decimal> {
  const out = new Map<string, Prisma.Decimal>()
  if (parts.length === 0) return out
  for (const m of months) {
    if (!parts.every((p) => p.has(m))) continue
    out.set(
      m,
      parts.reduce((sum, p) => sum.plus(p.get(m)!), new Prisma.Decimal(0))
    )
  }
  return out
}

// ---------------------------------------------------------------------------
// Wealthsimple PDF statements
// ---------------------------------------------------------------------------

export interface MonthValueDisagreement {
  month: string
  chosen: { kind: WealthsimpleStatementKind; value: Prisma.Decimal }
  other: { kind: WealthsimpleStatementKind; value: Prisma.Decimal }
}

/**
 * One account's month-end value from its monthly PDF statements (not the card:
 * see cardMonthEnds). Where a month has several statements, pickStatementValue
 * decides; months with none are absent. No carrying forward: Wealthsimple
 * issues these every month an account is open, activity or not.
 */
export function pdfMonthValues(
  statements: readonly WealthsimpleStatementValue[],
  months: readonly string[]
): { values: Map<string, Prisma.Decimal>; disagreements: MonthValueDisagreement[] } {
  const values = new Map<string, Prisma.Decimal>()
  const disagreements: MonthValueDisagreement[] = []
  for (const month of months) {
    const picked = pickStatementValue(
      statements.filter((s) => s.month === month && s.kind !== 'CREDIT_CARD')
    )
    if (!picked) continue
    values.set(month, picked.chosen.value)
    for (const d of picked.disagreements) {
      disagreements.push({
        month,
        chosen: { kind: picked.chosen.kind, value: picked.chosen.value },
        other: { kind: d.kind, value: d.value },
      })
    }
  }
  return { values, disagreements }
}

export interface LedgerRow {
  date: string // YYYY-MM-DD
  amount: Prisma.Decimal // out negative, in positive
}

/**
 * Ledger rows dated by when the card posted them. The ledger keeps the
 * transaction date, but a statement balance only holds rows posted by its
 * close: a charge made the 14th and posted the 16th is not on the 15th's
 * statement. Each ledger row that matches an export row (same transaction
 * date and amount, each export row used once) takes that row's post date;
 * any other row (a live feed row past the export) keeps its own date.
 */
export function postedLedger(
  ledger: readonly LedgerRow[],
  exportRows: readonly { date: string; postedDate?: string; amount: Prisma.Decimal }[]
): LedgerRow[] {
  const pool = new Map<string, string[]>()
  for (const r of exportRows) {
    if (!r.postedDate) continue
    const k = `${r.date}|${r.amount.toFixed(2)}`
    pool.set(k, [...(pool.get(k) ?? []), r.postedDate])
  }
  return ledger.map((r) => {
    const posted = pool.get(`${r.date}|${r.amount.toFixed(2)}`)?.shift()
    return posted ? { ...r, date: posted } : r
  })
}

/**
 * What a card owes at the end of `date`, from what it owed at the end of
 * `anchor.date` and the ledger between the two. A purchase (negative) adds to
 * what is owed and a payment (positive) takes from it, so going back undoes
 * rows after the date and going forward applies rows up to it.
 */
export function owedAt(
  anchor: { date: string; owed: Prisma.Decimal },
  rows: readonly LedgerRow[],
  date: string
): Prisma.Decimal {
  let owed = anchor.owed
  for (const r of rows) {
    if (date < anchor.date && r.date > date && r.date <= anchor.date) owed = owed.plus(r.amount)
    if (date > anchor.date && r.date > anchor.date && r.date <= date) owed = owed.minus(r.amount)
  }
  return owed
}

export interface CardMonthCheck {
  month: string
  fromPrevious: Prisma.Decimal // rolled forward from the statement before it (used)
  fromNext: Prisma.Decimal // rolled back from the statement whose period holds the month end
}

/**
 * Month-end amounts owed on a card whose statements run mid-month to
 * mid-month. Each month end is worked out from the statement before it,
 * rolled forward through the ledger rows dated inside the month itself (up to
 * one statement period), and cross-checked against the statement whose period
 * contains the month end, rolled back. The forward roll is preferred: by the
 * time a later statement exists the rows inside the month are settled, while
 * rows just after the month end can still be arriving (or arrive twice around
 * a source's cutover). The first month end, with no statement before it, is
 * rolled back from the one holding it; one before the first statement's
 * period is absent (the card was not open). Every month where the two rolls
 * disagree is returned as a check.
 */
export function cardMonthEnds(
  statements: readonly WealthsimpleStatementValue[],
  rows: readonly LedgerRow[],
  months: readonly string[]
): { values: Map<string, Prisma.Decimal>; checks: CardMonthCheck[] } {
  const sorted = statements
    .filter((s) => s.kind === 'CREDIT_CARD')
    .sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : 1))
  const values = new Map<string, Prisma.Decimal>()
  const checks: CardMonthCheck[] = []
  for (const month of months) {
    const end = monthEnd(month)
    const next = sorted.find((s) => s.periodStart <= end && end <= s.periodEnd)
    const previous = [...sorted].reverse().find((s) => s.periodEnd < end)
    const fromNext = next ? owedAt({ date: next.periodEnd, owed: next.value }, rows, end) : null
    const fromPrevious =
      previous && daysBetweenDates(previous.periodEnd, end) <= 31
        ? owedAt({ date: previous.periodEnd, owed: previous.value }, rows, end)
        : null
    const value = fromPrevious ?? fromNext
    if (!value) continue
    values.set(month, value)
    if (fromNext && fromPrevious && !fromNext.equals(fromPrevious)) {
      checks.push({ month, fromPrevious, fromNext })
    }
  }
  return { values, checks }
}

function daysBetweenDates(a: string, b: string): number {
  return Math.abs(Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000
}

/**
 * Month-end amounts owed on a card, rebuilt from one known balance (Plaid's
 * current balance and the day it was read) and the published ledger. Only
 * month ends the ledger reaches are answered: on or after the day before its
 * first covered day.
 */
export function deriveOwedBalances(
  anchor: { date: string; owed: Prisma.Decimal },
  rows: readonly LedgerRow[],
  coveredFrom: string,
  months: readonly string[]
): Map<string, Prisma.Decimal> {
  const out = new Map<string, Prisma.Decimal>()
  const settled = rows.filter((r) => r.date >= coveredFrom)
  for (const month of months) {
    const end = monthEnd(month)
    if (end < dayBefore(coveredFrom)) continue
    out.set(month, owedAt(anchor, settled, end))
  }
  return out
}

// ---------------------------------------------------------------------------
// Card statements implied by autopay
// ---------------------------------------------------------------------------

export interface StatementPeriodRows {
  rows: readonly { postedDate?: string; date: string; amount: Prisma.Decimal }[]
}

export interface AutopayChain {
  /** One statement per period: closes on its last processed date, owing `value`. */
  statements: WealthsimpleStatementValue[]
  /** Periods whose balance a later payment equals exactly. */
  matched: number
  /** Periods owing something with no payment equal to it. */
  unmatched: { close: string; owed: Prisma.Decimal }[]
}

const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/**
 * Statement balances of a card paid in full by autopay, from its activity
 * exports alone. Each period file holds the rows processed in one statement
 * period, so consecutive balances differ by the period's net activity, and
 * only the starting balance is unknown. The autopay a few weeks after each
 * close pays that statement's balance, so every payment in that window votes
 * for a starting balance; the one most payments agree on is used. Null when
 * fewer than two payments agree. A period that closed in credit has no
 * autopay and is not counted against the chain.
 */
export function statementsFromAutopay(
  periods: readonly StatementPeriodRows[],
  accountNumber: string
): AutopayChain | null {
  const posted = (r: StatementPeriodRows['rows'][number]) => r.postedDate ?? r.date
  const closes: string[] = []
  let firstDay = ''
  const cumulative: Prisma.Decimal[] = []
  let cum = new Prisma.Decimal(0)
  for (const p of periods) {
    if (p.rows.length === 0) continue
    // Owed grows by charges (negative ledger amounts) and shrinks by payments.
    cum = p.rows.reduce((sum, r) => sum.minus(r.amount), cum)
    const days = p.rows.map(posted).sort()
    if (!firstDay) firstDay = days[0]!
    closes.push(days.at(-1)!)
    cumulative.push(cum)
  }
  const payments = periods
    .flatMap((p) => p.rows)
    .filter((r) => r.amount.gt(0))
    .map((r) => ({ date: posted(r), amount: r.amount }))
  const inWindow = (close: string) =>
    payments.filter((p) => p.date > addDays(close, 10) && p.date <= addDays(close, 30))

  const votes = new Map<string, number>()
  closes.forEach((close, k) => {
    for (const p of inWindow(close)) {
      const start = p.amount.minus(cumulative[k]!).toFixed(2)
      votes.set(start, (votes.get(start) ?? 0) + 1)
    }
  })
  const best = [...votes].sort((a, b) => b[1] - a[1])[0]
  if (!best || best[1] < 2) return null
  const start = new Prisma.Decimal(best[0])

  const statements: WealthsimpleStatementValue[] = []
  const unmatched: AutopayChain['unmatched'] = []
  let matched = 0
  closes.forEach((close, k) => {
    const owed = start.plus(cumulative[k]!)
    statements.push({
      accountNumber,
      month: close.slice(0, 7),
      kind: 'CREDIT_CARD',
      value: owed,
      periodStart: k === 0 ? firstDay : addDays(closes[k - 1]!, 1),
      periodEnd: close,
    })
    const paid = inWindow(close).some((p) => p.amount.equals(owed))
    if (paid) matched++
    else if (owed.gt(0) && k < closes.length - 1) unmatched.push({ close, owed })
  })
  return { statements, matched, unmatched }
}

// ---------------------------------------------------------------------------
// Proposed cells
// ---------------------------------------------------------------------------

export type CellSource = 'pdf' | 'statement' | 'derived' | 'snapshot' | 'not-open' | 'closed' | ''

export interface ProposedCell {
  value: string // exact two-decimal string, or '' when unknown
  source: CellSource
}

export interface RowSources {
  pdf?: ReadonlyMap<string, Prisma.Decimal> | null
  statement?: ReadonlyMap<string, Prisma.Decimal> | null
  derived?: ReadonlyMap<string, Prisma.Decimal> | null
  snapshots: ReadonlyMap<string, Prisma.Decimal>
  /** First month the account was open (YYYY-MM); earlier months are `not-open`. */
  openFrom?: string | null
  /** Last month the account was open (YYYY-MM); later months are `closed`. */
  closedAfter?: string | null
}

/**
 * The first month an account was open: the earliest of its first activity
 * (`firsts`: first statement file, first PDF, first ledger row) and the
 * earliest month a statement source already answers with a non-zero balance
 * (`known`). The start of file coverage is not an opening date: a first
 * statement that opens on a non-zero balance (wealthsimpleSeries) means the
 * account already held it in the months before, and those months keep their
 * values instead of turning `not-open`. A zero balance before the first
 * activity is the account not existing yet (a CIBC statement opening at zero
 * answers the month before it), so it does not open the account early.
 */
export function openFromMonth(
  firsts: readonly (string | null | undefined)[],
  known: readonly (ReadonlyMap<string, Prisma.Decimal> | null | undefined)[]
): string | null {
  const months = [
    ...firsts.filter((m): m is string => Boolean(m)),
    ...known.flatMap((m) =>
      m ? [...m].filter(([, balance]) => !balance.isZero()).map(([month]) => month) : []
    ),
  ]
  return months.sort()[0] ?? null
}

/**
 * One account's cells, in order of trust: blank outside the months the
 * account was open, else the PDF statement, the CSV statement, a balance
 * derived from the ledger, the existing snapshot, or blank.
 */
export function proposeRow(months: readonly string[], src: RowSources): ProposedCell[] {
  return months.map((m) => {
    if (src.closedAfter && m > src.closedAfter) return { value: '', source: 'closed' }
    if (src.openFrom && m < src.openFrom) return { value: '', source: 'not-open' }
    for (const [source, map] of [
      ['pdf', src.pdf],
      ['statement', src.statement],
      ['derived', src.derived],
      ['snapshot', src.snapshots],
    ] as const) {
      const v = map?.get(m)
      if (v) return { value: v.toFixed(2), source }
    }
    return { value: '', source: '' }
  })
}

/** Months both maps answer where they differ. */
export function differingMonths(
  a: ReadonlyMap<string, Prisma.Decimal>,
  b: ReadonlyMap<string, Prisma.Decimal>
): { month: string; a: Prisma.Decimal; b: Prisma.Decimal }[] {
  const out: { month: string; a: Prisma.Decimal; b: Prisma.Decimal }[] = []
  for (const [month, av] of a) {
    const bv = b.get(month)
    if (bv && !av.equals(bv)) out.push({ month, a: av, b: bv })
  }
  return out.sort((x, y) => (x.month < y.month ? -1 : 1))
}
