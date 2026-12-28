import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Prisma } from '@prisma/client'

/**
 * Wealthsimple monthly PDF statements, read through `pdftotext -layout`.
 *
 * The CSV statements only carry an account's cash, so invested accounts show
 * nothing there. The PDFs carry the account's value, and they are the primary
 * net worth source for every account they cover. Files are named
 * `<ACCOUNTNO>CAD_<YYYY-MM>_<KIND>.pdf`:
 *
 * - BROKERAGE and PERFORMANCE: the "Total Portfolio" market value (cash plus
 *   holdings) at the end of the statement month. A line of credit shows a
 *   negative total.
 * - CASH: the chequing-style statement; its summary prints the opening and
 *   closing balance under "<MON> <D> BALANCE" headers.
 * - CREDIT_CARD: the card statement's "New balance", the amount owed at the
 *   statement date. The card's statement period runs mid-month to mid-month,
 *   so the period is returned too and month-end balances are worked out from
 *   it (lib/import/net-worth.ts).
 *
 * The parser is strict: a file whose text does not carry the expected value,
 * or whose period does not match the month in its name, is an error rather
 * than a guess.
 */

export type WealthsimpleStatementKind = 'BROKERAGE' | 'CASH' | 'PERFORMANCE' | 'CREDIT_CARD'

export interface WealthsimpleStatementValue {
  accountNumber: string // without the CAD suffix, e.g. the AccountAlias key
  month: string // YYYY-MM, from the file name
  kind: WealthsimpleStatementKind
  /**
   * BROKERAGE/PERFORMANCE: total market value (negative for a line of credit).
   * CASH: closing balance. CREDIT_CARD: amount owed (positive).
   */
  value: Prisma.Decimal
  periodStart: string // YYYY-MM-DD
  periodEnd: string // YYYY-MM-DD
}

export class WealthsimpleStatementError extends Error {
  constructor(filename: string, message: string) {
    super(`${filename}: ${message}`)
    this.name = 'WealthsimpleStatementError'
  }
}

const FILENAME = /^([A-Z0-9]+)CAD_(\d{4}-\d{2})_(BROKERAGE|CASH|PERFORMANCE|CREDIT_CARD)\.pdf$/u

/** True when a file name has the PDF statement shape. */
export function isWealthsimpleStatementPdf(filename: string): boolean {
  return FILENAME.test(baseName(filename))
}

function baseName(filename: string): string {
  return filename.split(/[\\/]/).pop() ?? filename
}

export function parseWealthsimpleStatementFilename(filename: string): {
  accountNumber: string
  month: string
  kind: WealthsimpleStatementKind
} {
  const base = baseName(filename)
  const m = FILENAME.exec(base)
  if (!m) throw new WealthsimpleStatementError(base, 'not a Wealthsimple PDF statement name')
  return { accountNumber: m[1]!, month: m[2]!, kind: m[3] as WealthsimpleStatementKind }
}

/** Any of the dashes pdftotext emits for a minus sign. */
const MINUS = '[-–‒−]'
/** `$1,234.56`, `-$1,234.56`, `$-1,234.56`, `–$1,234.56`. */
const MONEY = new RegExp(`(${MINUS})?\\$(${MINUS})?(\\d{1,3}(?:,\\d{3})*|\\d+)\\.(\\d{2})`, 'gu')

function moneyTokens(line: string): Prisma.Decimal[] {
  const out: Prisma.Decimal[] = []
  for (const m of line.matchAll(MONEY)) {
    const negative = Boolean(m[1] || m[2])
    out.push(new Prisma.Decimal(`${negative ? '-' : ''}${m[3]!.replace(/,/g, '')}.${m[4]}`))
  }
  return out
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

function monthIndex(name: string): number {
  const i = MONTHS.indexOf(name.slice(0, 3).toUpperCase())
  return i < 0 ? -1 : i + 1
}

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

function lastDay(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

/** "Statement Period … 2026-01-01 - 2026-01-31" on brokerage and performance statements. */
function isoPeriod(text: string): { start: string; end: string } | null {
  const m = /(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})/u.exec(text)
  return m ? { start: m[1]!, end: m[2]! } : null
}

/**
 * "Sep 1 - Sep 30, 2026" (cash) or "Aug 15 — Sep 14, 2026" (card), optionally
 * with the start year spelled out. A start month after the end month is in the
 * previous year.
 */
function wordPeriod(text: string): { start: string; end: string } | null {
  const m =
    /\b([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})(?:, (\d{4}))?\s*[-–—]\s*([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})\b/u.exec(
      text
    )
  if (!m) return null
  const sm = monthIndex(m[1]!)
  const em = monthIndex(m[4]!)
  if (sm < 0 || em < 0) return null
  const ey = Number(m[6])
  const sy = m[3] ? Number(m[3]) : sm > em ? ey - 1 : ey
  return { start: iso(sy, sm, Number(m[2])), end: iso(ey, em, Number(m[5])) }
}

function lines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n')
}

/** First money amount after the label, on the label's line or the next non-blank one. */
function valueAfter(text: string, label: RegExp): Prisma.Decimal | null {
  const all = lines(text)
  for (let i = 0; i < all.length; i++) {
    const at = all[i]!.search(label)
    if (at < 0) continue
    const same = moneyTokens(all[i]!.slice(at))
    if (same.length > 0) return same[0]!
    for (let j = i + 1; j < all.length && j <= i + 3; j++) {
      const next = moneyTokens(all[j]!)
      if (next.length > 0) return next[0]!
    }
    return null
  }
  return null
}

/** The closing figure under the "<MON> <D> BALANCE   <MON> <D> BALANCE" summary header. */
function cashClosing(text: string): Prisma.Decimal | null {
  const all = lines(text)
  const header = /\b[A-Z]{3} \d{1,2} BALANCE\s+[A-Z]{3} \d{1,2} BALANCE\b/u
  for (let i = 0; i < all.length; i++) {
    if (!header.test(all[i]!)) continue
    for (let j = i + 1; j < all.length && j <= i + 4; j++) {
      const tokens = moneyTokens(all[j]!)
      if (tokens.length === 2) return tokens[1]!
      if (tokens.length > 0) return null
    }
    return null
  }
  return null
}

export function parseWealthsimpleStatementText(
  text: string,
  filename: string
): WealthsimpleStatementValue {
  const name = parseWealthsimpleStatementFilename(filename)
  const base = baseName(filename)
  const fail = (message: string): never => {
    throw new WealthsimpleStatementError(base, message)
  }

  let value: Prisma.Decimal | null
  let period: { start: string; end: string } | null
  if (name.kind === 'BROKERAGE' || name.kind === 'PERFORMANCE') {
    const printed = /\b([A-Z0-9]+)CAD\b/u.exec(text.slice(text.indexOf('Account No.')))
    if (text.includes('Account No.') && printed && printed[1] !== name.accountNumber) {
      fail(`account number ${printed[1]} does not match the file name`)
    }
    period = isoPeriod(text)
    value = valueAfter(text, /Total Portfolio/u)
    if (!value) fail('no "Total Portfolio" value')
  } else if (name.kind === 'CASH') {
    period = wordPeriod(text)
    value = cashClosing(text)
    if (!value) fail('no closing balance in the summary')
  } else {
    period = wordPeriod(text)
    value = valueAfter(text, /New balance/u)
    if (!value) fail('no "New balance"')
  }
  if (!period) return fail('no statement period')

  // Monthly statements cover their calendar month; a card statement ends in it.
  if (name.kind === 'CREDIT_CARD') {
    if (period.end.slice(0, 7) !== name.month)
      fail(`period ends ${period.end}, not in ${name.month}`)
  } else if (period.start !== `${name.month}-01` || period.end !== lastDay(name.month)) {
    fail(`period ${period.start} – ${period.end} is not the month ${name.month}`)
  }

  return { ...name, value: value!, periodStart: period.start, periodEnd: period.end }
}

const execFileAsync = promisify(execFile)

/** Runs `pdftotext -layout` on one statement PDF and parses the result. */
export async function readWealthsimpleStatement(path: string): Promise<WealthsimpleStatementValue> {
  const { stdout } = await execFileAsync('pdftotext', ['-layout', path, '-'], {
    maxBuffer: 16 * 1024 * 1024,
  })
  return parseWealthsimpleStatementText(stdout, path)
}

/**
 * The account's total value for one month, from the statements it has.
 *
 * A chequing-style account gets both a BROKERAGE and a CASH statement each
 * month, and a managed account can get both a BROKERAGE and a PERFORMANCE
 * statement. The BROKERAGE "Total Portfolio" is the account's whole market
 * value, cash plus anything held, so it is the figure net worth needs. The
 * PERFORMANCE statement prints the same "Total Portfolio" summary, so it is the
 * fallback; the CASH statement only knows the cash ledger, which equals the
 * total only while nothing is invested, so it comes last. When two disagree the
 * pick still follows that order and the disagreement is returned for the
 * report.
 */
const PREFERENCE: WealthsimpleStatementKind[] = ['BROKERAGE', 'PERFORMANCE', 'CASH', 'CREDIT_CARD']

export function pickStatementValue(statements: readonly WealthsimpleStatementValue[]): {
  chosen: WealthsimpleStatementValue
  disagreements: WealthsimpleStatementValue[]
} | null {
  const sorted = [...statements].sort(
    (a, b) => PREFERENCE.indexOf(a.kind) - PREFERENCE.indexOf(b.kind)
  )
  const chosen = sorted[0]
  if (!chosen) return null
  return { chosen, disagreements: sorted.slice(1).filter((s) => !s.value.equals(chosen.value)) }
}
