import { Prisma } from '@prisma/client'
import { parse } from 'csv-parse/sync'
import type { ParsedRow } from './types'

const STATEMENT_HEADER = ['date', 'transaction', 'description', 'amount', 'balance', 'currency']
const CARD_HEADER = ['transaction_date', 'post_date', 'type', 'details', 'amount', 'currency']

/** `<display name>-<YYYY-MM>-01-monthly-statement-transactions-<ACCOUNTNO>CAD.csv` */
const STATEMENT_FILENAME =
  /^(.*)-(\d{4}-\d{2})-01-monthly-statement-transactions-([A-Z0-9]+)CAD\.csv$/u

const DATE = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT = /^-?\d+(\.\d+)?$/

export const WS_CARD_KEY = 'ws-card'

export interface WealthsimpleStatementName {
  displayName: string
  month: string // YYYY-MM
  accountNumber: string
}

/** Reads the account number (the AccountAlias key) and month out of a statement file name. */
export function parseWealthsimpleFilename(filename: string): WealthsimpleStatementName {
  const base = filename.split(/[\\/]/).pop() ?? filename
  const match = STATEMENT_FILENAME.exec(base.normalize('NFC'))
  if (!match) throw new Error(`Not a Wealthsimple statement file name: ${base}`)
  const [, displayName = '', month = '', accountNumber = ''] = match
  return { displayName, month, accountNumber }
}

type SixCells = [string, string, string, string, string, string]

/** Parses and checks the header; csv-parse rejects any row whose column count differs from it. */
function readCsv(csv: string, header: string[], label: string): SixCells[] {
  const records = parse(csv.replace(/^\uFEFF/, ''), {
    relax_column_count: false,
    skip_empty_lines: true,
  }) as string[][]
  const [first, ...rows] = records
  const got = (first ?? []).map((h) => h.trim().toLowerCase())
  if (got.length !== header.length || got.some((h, i) => h !== header[i])) {
    throw new Error(`${label}: unexpected header "${(first ?? []).join(',')}"`)
  }
  return rows as SixCells[]
}

function money(raw: string, label: string, line: number): Prisma.Decimal {
  const value = raw.trim()
  if (!AMOUNT.test(value)) throw new Error(`${label} line ${line}: bad amount "${raw}"`)
  return new Prisma.Decimal(value)
}

function date(raw: string, label: string, line: number): string {
  const value = raw.trim()
  if (!DATE.test(value)) throw new Error(`${label} line ${line}: bad date "${raw}"`)
  return value
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

/**
 * A Wealthsimple monthly statement (cash or investment account).
 * Amounts are already signed money-out-negative. `balance` is the running cash
 * balance after each row, in file order, and is kept as `runningBalance`.
 * Non-CAD rows (securities lending, crypto movements) are always amount 0 and are skipped.
 * `originalDescription` keeps the Wealthsimple transaction code in front (`BUY: …`)
 * because the description alone is often generic.
 */
export function parseWealthsimpleStatement(csv: string, filename: string): ParsedRow[] {
  const { accountNumber } = parseWealthsimpleFilename(filename)
  const label = `Wealthsimple statement ${accountNumber}`
  const rows = readCsv(csv, STATEMENT_HEADER, label)
  const out: ParsedRow[] = []
  rows.forEach(([d, code, description, amount, balance, currency], i) => {
    const line = i + 2
    if (currency.trim().toUpperCase() !== 'CAD') return
    const text = clean(description)
    out.push({
      sourceKey: accountNumber,
      date: date(d, label, line),
      amount: money(amount, label, line),
      description: text,
      originalDescription: `${code.trim()}: ${description}`,
      pending: false,
      runningBalance: money(balance, label, line),
    })
  })
  return dropDuplicatedBillPayments(out)
}

const GENERIC_BILL_PAYMENT = /^Online bill payment \(executed at [^)]*\)$/

/**
 * Wealthsimple statements can list one online bill payment twice: once with
 * the payee ("Online bill payment for VISA - …") and once without ("Online
 * bill payment (executed at …)"), and debit the running balance for both. The
 * payee only receives one payment and the account's live balance reflects one,
 * so the statement over-debits and its closing balance no longer matches the
 * next statement's opening. The payee-less twin is dropped and every later
 * running balance in the file is raised by its amount, so the file chains into
 * the next month again.
 */
export function dropDuplicatedBillPayments(rows: ParsedRow[]): ParsedRow[] {
  const isBill = (r: ParsedRow) => r.originalDescription.startsWith('OBP_OUT:')
  const named = rows.filter((r) => isBill(r) && !GENERIC_BILL_PAYMENT.test(r.description))
  const used = new Set<ParsedRow>()
  const drop = new Set<ParsedRow>()
  for (const r of rows) {
    if (!isBill(r) || !GENERIC_BILL_PAYMENT.test(r.description)) continue
    const twin = named.find((n) => !used.has(n) && n.date === r.date && n.amount.equals(r.amount))
    if (!twin) continue
    used.add(twin)
    drop.add(r)
  }
  if (drop.size === 0) return rows
  let correction = new Prisma.Decimal(0)
  const out: ParsedRow[] = []
  for (const r of rows) {
    if (drop.has(r)) {
      correction = correction.minus(r.amount)
      continue
    }
    out.push(
      correction.isZero() || !r.runningBalance
        ? r
        : { ...r, runningBalance: r.runningBalance.plus(correction) }
    )
  }
  return out
}

/**
 * True when a statement closes: opening (first balance minus first amount)
 * plus the sum of amounts equals the last balance. Row order inside a file can
 * differ from posting order, so this is the check that always holds.
 */
export function wealthsimpleStatementCloses(rows: ParsedRow[]): boolean {
  if (rows.length === 0) return true
  const first = rows[0]
  const last = rows[rows.length - 1]
  if (!first?.runningBalance || !last?.runningBalance) return false
  const opening = first.runningBalance.minus(first.amount)
  const total = rows.reduce((sum, r) => sum.plus(r.amount), new Prisma.Decimal(0))
  return opening.plus(total).equals(last.runningBalance)
}

/**
 * A Wealthsimple credit card statement. The file's sign is inverted
 * (purchases positive, payments negative), so amounts are negated.
 * The row date is the transaction date; the post date, which decides the
 * statement a row lands on, is kept as `postedDate`.
 */
export function parseWealthsimpleCard(csv: string): ParsedRow[] {
  const label = 'Wealthsimple card statement'
  const rows = readCsv(csv, CARD_HEADER, label)
  const out: ParsedRow[] = []
  rows.forEach(([txDate, postDate, type, details, amount, currency], i) => {
    const line = i + 2
    if (currency.trim().toUpperCase() !== 'CAD') return
    out.push({
      sourceKey: WS_CARD_KEY,
      date: date(txDate, label, line),
      amount: money(amount, label, line).negated(),
      description: clean(details),
      originalDescription: `${type.trim()}: ${details}`,
      pending: false,
      postedDate: date(postDate, label, line),
    })
  })
  return out
}
