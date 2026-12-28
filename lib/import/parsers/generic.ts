import { Prisma } from '@prisma/client'
import { parse } from 'csv-parse/sync'
import { normaliseName } from '../normalise'
import type { ParsedRow } from './types'

/**
 * Any bank's CSV: a header row naming a date column, a description column and
 * either one signed amount column (negative is money out) or a debit and a
 * credit column (debit is money out). Columns are found by name, anywhere in
 * the header, whatever the case. The file name, normalised, is the account
 * key, so each file name maps to one account.
 */

/** What a generic file needs, for the error a file with other columns gets. */
export const GENERIC_NEEDS =
  'a generic CSV needs a date column, a description column and an amount column (or debit and credit columns) in its first row'

const DATE_NAMES = ['date', 'transaction date', 'posted date', 'posting date']
const DESCRIPTION_NAMES = [
  'description',
  'merchant',
  'payee',
  'name',
  'details',
  'memo',
  'transaction',
]
const AMOUNT_NAMES = ['amount']
const DEBIT_NAMES = ['debit', 'withdrawal', 'withdrawals']
const CREDIT_NAMES = ['credit', 'deposit', 'deposits']
/**
 * A column that says whether each row is money in or out. Beside a single
 * amount column it means the amounts are unsigned, so their sign cannot be
 * read from the number.
 */
const DIRECTION_NAMES = [
  'type',
  'transaction type',
  'dr/cr',
  'cr/dr',
  'debit/credit',
  'credit/debit',
  'direction',
]

export interface GenericColumns {
  date: number
  description: number
  /** One signed column, or the debit and credit pair. */
  money: { amount: number } | { debit: number; credit: number }
}

const cell = (value: string) =>
  value
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()

/** The first of `names` the header has, in the order the names are listed. */
function columnOf(header: readonly string[], names: readonly string[]): number {
  for (const name of names) {
    const i = header.indexOf(name)
    if (i >= 0) return i
  }
  return -1
}

/** Finds the generic columns in a header row, or says which kinds are missing. */
export function genericColumns(
  headerRow: readonly string[]
): { ok: true; columns: GenericColumns } | { ok: false; missing: string[] } {
  const header = headerRow.map(cell)
  const date = columnOf(header, DATE_NAMES)
  const description = columnOf(header, DESCRIPTION_NAMES)
  const amount = columnOf(header, AMOUNT_NAMES)
  const debit = columnOf(header, DEBIT_NAMES)
  const credit = columnOf(header, CREDIT_NAMES)
  const money: GenericColumns['money'] | null =
    amount >= 0 ? { amount } : debit >= 0 && credit >= 0 ? { debit, credit } : null

  const missing: string[] = []
  if (date < 0) missing.push('date')
  if (description < 0) missing.push('description')
  if (!money) missing.push('amount')
  if (missing.length > 0 || !money) return { ok: false, missing }
  return { ok: true, columns: { date, description, money } }
}

type Record_ = { record: string[]; info: { lines: number } }

function readRecords(csv: string): Record_[] {
  return parse(csv, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
    trim: false,
    info: true,
  }) as Record_[]
}

/** The header row of a CSV, read with the same quote handling as the rows. */
export function genericHeader(csv: string): string[] {
  try {
    return readRecords(csv)[0]?.record ?? []
  } catch {
    return []
  }
}

/** The account key a file name gives: its name without the extension, normalised. */
export function genericSourceKey(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename
  return normaliseName(base.replace(/\.[^.]+$/, '')).slice(0, 255)
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

/** 1–12 for a month name or an abbreviation of three or more letters ("Jan", "Sept."), else 0. */
function monthNumber(name: string): number {
  const n = name.toLowerCase().replace(/\.$/, '')
  if (n.length < 3) return 0
  return MONTHS.findIndex((m) => m === n || (n.length <= 4 && m.startsWith(n))) + 1
}

/** YYYY-MM-DD when the parts are a day that exists, else null. */
function iso(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1) return null
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null
  }
  return d.toISOString().slice(0, 10)
}

const ISO_RE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/
const NUMERIC_RE = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/
/** "Jan 5, 2026", "January 5 2026". */
const MONTH_FIRST_RE = /^(\p{L}+\.?)[\s-]+(\d{1,2}),?[\s-]+(\d{4})$/u
/** "5 Jan 2026", "5-Jan-2026". */
const DAY_FIRST_RE = /^(\d{1,2})[\s-]+(\p{L}+\.?),?[\s-]+(\d{4})$/u

export type NumericOrder = 'day-first' | 'month-first'

/**
 * Whether the file's `a/b/YYYY` dates are day-first or month-first, from every
 * such date in it: a first part over 12 can only be a day, a second part over
 * 12 likewise. Null when no date settles it (or none is in that form).
 * Throws when the file holds both kinds.
 */
export function numericDateOrder(dates: readonly string[]): NumericOrder | null {
  let dayFirst = false
  let monthFirst = false
  for (const raw of dates) {
    const m = NUMERIC_RE.exec(raw.trim())
    if (!m) continue
    if (Number(m[1]) > 12) dayFirst = true
    if (Number(m[2]) > 12) monthFirst = true
  }
  if (dayFirst && monthFirst) {
    throw new Error(
      'dates mix day-first and month-first forms; use YYYY-MM-DD dates so they cannot be misread'
    )
  }
  return dayFirst ? 'day-first' : monthFirst ? 'month-first' : null
}

/** One date cell as YYYY-MM-DD. `order` is the file's numeric order, null when undecided. */
function toDate(raw: string, order: NumericOrder | null, line: number): string {
  const value = raw.trim()
  const bad = () => new Error(`line ${line}: bad date "${raw}"`)

  let m = ISO_RE.exec(value)
  if (m) {
    const date = iso(Number(m[1]), Number(m[2]), Number(m[3]))
    if (!date) throw bad()
    return date
  }
  m = NUMERIC_RE.exec(value)
  if (m) {
    const a = Number(m[1])
    const b = Number(m[2])
    const year = Number(m[3])
    // The same number twice reads the same either way.
    if (!order && a !== b) {
      throw new Error(
        `line ${line}: cannot tell whether "${raw}" is day first or month first, and no other date in the file settles it; use YYYY-MM-DD dates`
      )
    }
    const date = order === 'day-first' ? iso(year, b, a) : iso(year, a, b)
    if (!date) throw bad()
    return date
  }
  m = MONTH_FIRST_RE.exec(value)
  if (m) {
    const date = iso(Number(m[3]), monthNumber(m[1]!), Number(m[2]))
    if (!date) throw bad()
    return date
  }
  m = DAY_FIRST_RE.exec(value)
  if (m) {
    const date = iso(Number(m[3]), monthNumber(m[2]!), Number(m[1]))
    if (!date) throw bad()
    return date
  }
  throw bad()
}

/**
 * One money cell: `$` and spaces are dropped, `(12.34)` is negative. A comma
 * is accepted only as a thousands separator ("1,234.56"): "12,34" could be
 * twelve dollars or twelve hundred, so it is refused rather than guessed. At
 * most two decimals. Null for an empty cell.
 */
function toMoney(raw: string, line: number): Prisma.Decimal | null {
  let cleaned = raw.replace(/[$\s]/g, '').replace(/\u2212/g, '-')
  if (cleaned === '') return null
  if (cleaned.includes(',')) {
    if (!/^[+-]?\(?\d{1,3}(,\d{3})+(\.\d+)?\)?$/.test(cleaned)) {
      throw new Error(
        `line ${line}: bad amount "${raw}"; use a point for cents and commas only between thousands`
      )
    }
    cleaned = cleaned.replace(/,/g, '')
  }
  let negative = false
  const wrapped = /^\((.*)\)$/.exec(cleaned)
  if (wrapped) {
    negative = true
    cleaned = wrapped[1]!
    if (!/^\d/.test(cleaned) && !cleaned.startsWith('.')) cleaned = ''
  }
  if (!/^[+-]?(\d+(\.\d{1,2})?|\.\d{1,2})$/.test(cleaned)) {
    throw new Error(`line ${line}: bad amount "${raw}"`)
  }
  const value = new Prisma.Decimal(cleaned)
  return negative ? value.negated() : value
}

/**
 * Parses a generic CSV. Throws, naming the line, on a date that cannot be read
 * for certain, a bad amount, or a row with no amount.
 */
export function parseGeneric(csv: string, filename: string): ParsedRow[] {
  const [headerRecord, ...body] = readRecords(csv)
  if (!headerRecord) return []
  const found = genericColumns(headerRecord.record)
  if (!found.ok) {
    throw new Error(`no ${found.missing.join(', ')} column; ${GENERIC_NEEDS}`)
  }
  const { columns } = found
  if ('amount' in columns.money) {
    const header = headerRecord.record.map(cell)
    const direction = DIRECTION_NAMES.find((name) => header.includes(name))
    if (direction) {
      throw new Error(
        `the "${direction}" column says which rows are money out, so the amounts are not signed; ` +
          'give the file one amount column where money out is negative, or debit and credit columns'
      )
    }
  }

  const sourceKey = genericSourceKey(filename)
  if (!sourceKey) {
    throw new Error('the file name has no letters or numbers to name its account by')
  }

  // A row of empty cells (a trailing ",,,") is not a transaction.
  const rows = body.filter(({ record }) => record.some((c) => c.trim() !== ''))
  const order = numericDateOrder(rows.map(({ record }) => record[columns.date] ?? ''))

  return rows.map(({ record, info }) => {
    const line = info.lines
    const date = toDate(record[columns.date] ?? '', order, line)

    let amount: Prisma.Decimal
    if ('amount' in columns.money) {
      const value = toMoney(record[columns.money.amount] ?? '', line)
      if (!value) throw new Error(`line ${line}: no amount`)
      amount = value
    } else {
      const debit = toMoney(record[columns.money.debit] ?? '', line)
      const credit = toMoney(record[columns.money.credit] ?? '', line)
      if (!debit && !credit) throw new Error(`line ${line}: no amount`)
      // A signed debit or credit could mean a reversal or just a sign habit.
      if (debit?.isNegative() || credit?.isNegative()) {
        throw new Error(
          `line ${line}: a negative debit or credit cannot be read for certain; use one signed amount column`
        )
      }
      if (debit && credit && !debit.isZero() && !credit.isZero()) {
        throw new Error(`line ${line}: both a debit and a credit; a row is one or the other`)
      }
      amount = (credit ?? new Prisma.Decimal(0)).minus(debit ?? new Prisma.Decimal(0))
    }

    const rawDescription = record[columns.description] ?? ''
    return {
      sourceKey,
      date,
      amount,
      description: rawDescription.replace(/\s+/g, ' ').trim(),
      originalDescription: rawDescription,
      pending: false,
    }
  })
}
