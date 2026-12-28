import type { RecurringFrequency, RecurringStatus } from '@prisma/client'
import { normaliseName } from '@/lib/import/normalise'
import { isCalendarDay } from '@/lib/finance/calendar-day'

/**
 * Light recurring-stream logic. Pure, pinned by
 * tests/unit/recurring.spec.ts.
 *
 * Detection proposes monthly streams only: the same normalised merchant on the
 * same account in at least 3 consecutive months, ending this month or last,
 * with every month's total within 10% of the median.
 */

export const AMOUNT_TOLERANCE = 0.1
/** How far a known bill's amount may move and still be the same bill. */
export const CHANGED_AMOUNT_TOLERANCE = 0.25
export const DATE_TOLERANCE_DAYS = 5
export const MIN_MONTHS = 3

export interface RecurringRow {
  date: Date
  /** Signed: money out negative. */
  amount: number
  merchantKey: string
  accountId: string
}

export interface Candidate {
  merchantKey: string
  accountId: string
  /** Signed median of the run's monthly totals. */
  amount: number
  frequency: 'MONTHLY'
  /** Median day of month across the run. */
  dayOfMonth: number
  lastDate: Date
  /** Length of the consecutive run. */
  months: number
}

export interface StreamLike {
  merchantKey: string
  accountId: string | null
  amount: number
  frequency: RecurringFrequency
  dayOfMonth: number | null
  status: RecurringStatus
}

export interface DueItem<S extends StreamLike> {
  stream: S
  expectedDate: Date
  paid: boolean
}

export interface MonarchStreamItem {
  name?: string | null
  merchant?: string | null
  frequency?: string | null
  next_forecasted_date?: string | null
  last_paid_date?: string | null
  account?: string | null
  category?: string | null
  amount: number
}

export interface RecurringDraft {
  name: string
  merchantKey: string
  accountId: string | null
  categoryId: string | null
  amount: number
  frequency: RecurringFrequency
  dayOfMonth: number | null
  lastDate: Date | null
  status: RecurringStatus
  source: 'monarch'
}

const round2 = (n: number) => Math.round(n * 100) / 100
const monthOf = (d: Date) => d.toISOString().slice(0, 7)
const DAY = 86_400_000

function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return monthOf(new Date(Date.UTC(y, m - 1 + delta, 1)))
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

/** Within `tol` of `ref` by magnitude, same sign. */
export function amountMatches(amount: number, ref: number, tol = AMOUNT_TOLERANCE): boolean {
  if (ref === 0 || Math.sign(amount) !== Math.sign(ref)) return false
  return Math.abs(amount - ref) <= Math.abs(ref) * tol + 1e-9
}

export function detectStreams(rows: RecurringRow[], today: Date): Candidate[] {
  const current = monthOf(today)
  const previous = addMonths(current, -1)

  const byKey = new Map<string, RecurringRow[]>()
  for (const r of rows) {
    if (!r.merchantKey || r.amount === 0 || r.date.getTime() > today.getTime()) continue
    const k = `${r.merchantKey}\u0000${r.accountId}`
    const list = byKey.get(k) ?? []
    list.push(r)
    byKey.set(k, list)
  }

  const out: Candidate[] = []
  for (const list of byKey.values()) {
    const months = new Map<string, RecurringRow[]>()
    for (const r of list) {
      const m = monthOf(r.date)
      months.set(m, [...(months.get(m) ?? []), r])
    }

    // The latest run of consecutive months.
    const sorted = [...months.keys()].sort()
    const last = sorted[sorted.length - 1]!
    if (last !== current && last !== previous) continue
    const run = [last]
    while (months.has(addMonths(run[0]!, -1))) run.unshift(addMonths(run[0]!, -1))
    if (run.length < MIN_MONTHS) continue

    const totals = run.map((m) => months.get(m)!.reduce((s, r) => s + r.amount, 0))
    const med = median(totals)
    if (!totals.every((t) => amountMatches(t, med))) continue

    const runRows = run.flatMap((m) => months.get(m)!)
    const lastDate = runRows.reduce((d, r) => (r.date > d ? r.date : d), runRows[0]!.date)
    out.push({
      merchantKey: list[0]!.merchantKey,
      accountId: list[0]!.accountId,
      amount: round2(med),
      frequency: 'MONTHLY',
      dayOfMonth: Math.round(median(runRows.map((r) => r.date.getUTCDate()))),
      lastDate,
      months: run.length,
    })
  }

  return out.sort((a, b) => a.merchantKey.localeCompare(b.merchantKey))
}

/**
 * A row pays a stream when either normalised name contains the other as whole
 * words: bank text "bell mobility" pays a stream named "bell", and "apple com
 * bill" pays "apple".
 */
export function merchantMatches(rowKey: string, streamKey: string): boolean {
  if (!rowKey || !streamKey) return false
  if (rowKey === streamKey) return true
  const padded = (k: string) => ` ${k} `
  return padded(rowKey).includes(padded(streamKey)) || padded(streamKey).includes(padded(rowKey))
}

/**
 * A detected candidate is already tracked when a stored stream on its account,
 * or one with no account, would match its rows. Uses the same rule as
 * `dueThisMonth`, so a stream renamed to a shorter name still covers its
 * original bank text and is not suggested again.
 */
export function candidateCovered(
  candidate: { merchantKey: string; accountId: string },
  streams: { merchantKey: string; accountId: string | null }[]
): boolean {
  return streams.some(
    (s) =>
      (s.accountId === null || s.accountId === candidate.accountId) &&
      merchantMatches(candidate.merchantKey, s.merchantKey)
  )
}

/**
 * Active monthly streams with this month's expected date, and whether a
 * matching transaction (merchant, account when the stream has one, date within
 * ±5 days) has landed. "Due" is `paid === false`.
 *
 * A transaction pays one stream only. Amounts within 10% match first, the
 * closest pair of stream and row first. A stream still unpaid on its expected
 * date then takes a row up to CHANGED_AMOUNT_TOLERANCE away (a hydro bill that
 * rose), but only when it is the one charge left near its date: with several,
 * which one is the bill would be a guess. Before that date such a row is more
 * likely another purchase at the same merchant, so the bill stays due.
 */
export function dueThisMonth<S extends StreamLike>(
  streams: S[],
  rows: RecurringRow[],
  today: Date
): DueItem<S>[] {
  const y = today.getUTCFullYear()
  const m = today.getUTCMonth()
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()

  const items: DueItem<S>[] = streams
    .filter((s) => s.status === 'ACTIVE' && s.frequency === 'MONTHLY')
    .map((stream) => {
      const day = Math.min(Math.max(stream.dayOfMonth ?? 1, 1), lastDay)
      return { stream, expectedDate: new Date(Date.UTC(y, m, day)), paid: false }
    })

  // Every row that could be each stream's payment, by all but the amount.
  const near = items.map(({ stream, expectedDate }) =>
    rows.filter(
      (r) =>
        merchantMatches(r.merchantKey, stream.merchantKey) &&
        (stream.accountId === null || r.accountId === stream.accountId) &&
        Math.sign(r.amount) === Math.sign(stream.amount) &&
        Math.abs(r.date.getTime() - expectedDate.getTime()) <= DATE_TOLERANCE_DAYS * DAY
    )
  )

  const used = new Set<RecurringRow>()
  const claim = (rowsFor: (i: number) => RecurringRow[], tol: number) => {
    const pairs = items.flatMap((item, i) =>
      item.paid
        ? []
        : rowsFor(i)
            .filter((r) => amountMatches(r.amount, item.stream.amount, tol))
            .map((r) => ({
              item,
              r,
              off: Math.abs(r.amount - item.stream.amount),
              days: Math.abs(r.date.getTime() - item.expectedDate.getTime()),
            }))
    )
    pairs.sort((a, b) => a.off - b.off || a.days - b.days)
    for (const { item, r } of pairs) {
      if (item.paid || used.has(r)) continue
      item.paid = true
      used.add(r)
    }
  }
  claim((i) => near[i]!, AMOUNT_TOLERANCE)
  const left = near.map((list) => list.filter((r) => !used.has(r)))
  claim(
    (i) => (items[i]!.expectedDate <= today && left[i]!.length === 1 ? left[i]! : []),
    CHANGED_AMOUNT_TOLERANCE
  )

  return items.sort((a, b) => a.expectedDate.getTime() - b.expectedDate.getTime())
}

const FREQUENCIES: Record<string, RecurringFrequency> = {
  weekly: 'WEEKLY',
  biweekly: 'BIWEEKLY',
  monthly: 'MONTHLY',
  quarterly: 'QUARTERLY',
  yearly: 'YEARLY',
  annually: 'YEARLY',
}

const parseDate = (s: string | null | undefined) =>
  s && isCalendarDay(s) ? new Date(`${s}T00:00:00Z`) : null

/**
 * A Monarch connector recurring item as a stream to insert. Null when its
 * frequency has no RecurringFrequency counterpart or it has no name.
 */
export function monarchStreamToDraft(
  item: MonarchStreamItem,
  resolveAccount: (name: string) => string | null,
  resolveCategory: (name: string) => string | null
): RecurringDraft | null {
  const frequency = FREQUENCIES[(item.frequency ?? '').toLowerCase().replace(/[^a-z]/g, '')]
  const name = (item.name || item.merchant || '').trim()
  const merchantKey = normaliseName(item.merchant || name)
  if (!frequency || !name || !merchantKey) return null

  const lastDate = parseDate(item.last_paid_date)
  const anchor = parseDate(item.next_forecasted_date) ?? lastDate
  return {
    name: name.slice(0, 100),
    merchantKey: merchantKey.slice(0, 255),
    accountId: item.account ? resolveAccount(item.account) : null,
    categoryId: item.category ? resolveCategory(item.category) : null,
    amount: round2(item.amount),
    frequency,
    dayOfMonth: anchor ? anchor.getUTCDate() : null,
    lastDate,
    status: 'ACTIVE',
    source: 'monarch',
  }
}

export const STREAM_NAME_MAX = 100

/**
 * A stream's name and the key payments are matched by. `dueThisMonth` compares
 * the key with each row's normalised description, so the key follows the name.
 */
export function streamKey(raw: unknown): { name: string; merchantKey: string } {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name || name.length > STREAM_NAME_MAX) {
    throw new Error('Give the stream a name up to 100 characters')
  }
  const merchantKey = normaliseName(name).slice(0, 255)
  if (!merchantKey) throw new Error('Use letters or numbers in the name')
  return { name, merchantKey }
}

/**
 * The fields a rename writes. A changed name re-keys the stream, so a bill
 * imported with a wrong key can be fixed by naming it as the bank does; an
 * unchanged name keeps the stored key (a Monarch stream's key came from its
 * merchant, not its name).
 */
export function streamNameUpdate(
  currentName: string,
  raw: unknown
): { name: string; merchantKey?: string } {
  const next = streamKey(raw)
  return next.name === currentName ? { name: next.name } : next
}

export interface ManualStreamInput {
  name: unknown
  /** Positive; `kind` gives the sign. In BASE_CURRENCY. */
  amount: unknown
  kind: 'expense' | 'income'
  dayOfMonth: unknown
  categoryId?: string | null
}

export interface ManualStreamDraft extends Omit<RecurringDraft, 'source'> {
  source: 'manual'
}

/**
 * A bill or income added by hand: active, monthly, on any account (so its
 * amount is in BASE_CURRENCY, as streams with no account are), keyed by its
 * name. Two may share a name on different days; the day tells their payments
 * apart.
 */
export function manualStreamDraft(input: ManualStreamInput): ManualStreamDraft {
  const { name, merchantKey } = streamKey(input.name)
  if (input.kind !== 'expense' && input.kind !== 'income') {
    throw new Error('Choose bill or income')
  }
  const amount = typeof input.amount === 'number' ? input.amount : Number.NaN
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e10 || round2(amount) === 0) {
    throw new Error('Enter an amount above $0')
  }
  const day = input.dayOfMonth
  if (!(typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31)) {
    throw new Error('Pick a day from 1 to 31')
  }
  return {
    name,
    merchantKey,
    accountId: null,
    categoryId: input.categoryId ?? null,
    amount: input.kind === 'expense' ? -round2(amount) : round2(amount),
    frequency: 'MONTHLY',
    dayOfMonth: day,
    lastDate: null,
    status: 'ACTIVE',
    source: 'manual',
  }
}

/**
 * A stream's amount in the base currency, for display and combined totals.
 * Streams keep their account's own currency for payment matching
 * (dueThisMonth compares native amounts); one with no account is already in
 * the base currency.
 */
export function streamAmountInBase(
  stream: { accountId: string | null; amount: number },
  toBase: (accountId: string, amount: number) => number
): number {
  if (!stream.accountId) return stream.amount
  return Math.round(toBase(stream.accountId, stream.amount) * 100) / 100
}

export interface RecurringSummary {
  /** Paid expense streams this month. */
  paidCount: number
  /** Expense streams this month; income streams are not bills. */
  totalCount: number
  /** Unpaid expense streams, as a positive amount. */
  stillDue: number
}

/**
 * The bills figures every screen shows ("8 of 12 paid", "Still due this
 * month"), from the month's streams: expenses (money out) only.
 */
export function recurringSummary(items: { amount: number; paid: boolean }[]): RecurringSummary {
  const bills = items.filter((i) => i.amount < 0)
  return {
    paidCount: bills.filter((i) => i.paid).length,
    totalCount: bills.length,
    stillDue:
      Math.round(bills.filter((i) => !i.paid).reduce((s, i) => s - i.amount, 0) * 100) / 100,
  }
}
