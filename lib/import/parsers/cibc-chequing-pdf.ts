import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Prisma } from '@prisma/client'
import type { ParsedRow } from './types'

/**
 * CIBC chequing PDF statements, read through `pdftotext -layout`.
 *
 * The CSV export is the row source for this account; the PDFs reconcile it
 * month by month and give the month-end balances for net worth. So this
 * parser's job is to be strict: every printed running balance must equal the
 * previous one plus the row's amount, the column totals must match the
 * summary, and opening minus withdrawals plus deposits must equal closing.
 * Anything that does not add up throws with the line that broke it.
 *
 * Layout notes (see the export profile):
 * - Column positions move from page to page, so each page's table header
 *   sets them. Amounts are right-aligned; a token is classed by the nearest
 *   column right edge, and tokens left of the Withdrawals column are part of
 *   the description (FX rates, fee breakdowns).
 * - The date shows only on the first row of a date group; it carries forward.
 * - Amount and balance sit on a row's first line; continuation lines follow
 *   at the Description column.
 * - The closing value in the summary is on the line above its label.
 */

export const CIBC_CHEQUING_KEY = 'cibc-chequing'

export interface CibcStatement {
  periodStart: string // YYYY-MM-DD
  periodEnd: string // YYYY-MM-DD
  openingBalance: Prisma.Decimal
  closingBalance: Prisma.Decimal
  withdrawals: Prisma.Decimal // summary total, positive
  deposits: Prisma.Decimal // summary total, positive
  rows: ParsedRow[]
}

export class CibcStatementError extends Error {
  constructor(
    message: string,
    readonly lineNumber?: number,
    readonly line?: string
  ) {
    super(
      lineNumber === undefined
        ? message
        : `${message} (line ${lineNumber}: ${JSON.stringify(line?.trim())})`
    )
    this.name = 'CibcStatementError'
  }
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}

const MONTH = '([A-Z][a-z]{2,3})\\.?'
const MONEY = '\\(?-?\\$?-?\\d{1,3}(?:,\\d{3})*\\.\\d{2}\\)?'
const AMOUNT_TOKEN = new RegExp(`(?<![\\d.,])${MONEY}(?![\\d])`, 'g')
const PERIOD = new RegExp(`${MONTH}\\s+(\\d{1,2})\\s+to\\s+${MONTH}\\s+(\\d{1,2}),\\s+(\\d{4})`)
const OPENING_SUMMARY = new RegExp(`^\\s*Opening balance on .*?\\d{4}\\s+(${MONEY})`)
const WITHDRAWALS_SUMMARY = new RegExp(`^\\s*Withdrawals\\s+-\\s+(${MONEY})`)
const DEPOSITS_SUMMARY = new RegExp(`^\\s*Deposits\\s+\\+\\s+(${MONEY})`)
const CLOSING_SUMMARY_VALUE = new RegExp(`^\\s*=\\s+(${MONEY})`)
const CLOSING_SUMMARY_LABEL = /^\s*Closing balance on /
const TABLE_HEADER =
  /^\s*Date\s+Description\s+Withdrawals \(\$\)\s+Deposits \(\$\)\s+Balance \(\$\)/
const ROW_DATE = new RegExp(`^(\\s*)${MONTH}\\s(\\d{1,2})(?=\\s)`)
const PAGE_END = /\(continued on next page\)|Page \d+ of \d+/

function money(token: string, lineNumber?: number, line?: string): Prisma.Decimal {
  const negative = token.includes('-') || (token.startsWith('(') && token.endsWith(')'))
  const digits = token.replace(/[()$,\-\s]/g, '')
  if (!/^\d+\.\d{2}$/.test(digits))
    throw new CibcStatementError(`Unreadable amount ${token}`, lineNumber, line)
  const value = new Prisma.Decimal(digits)
  return negative ? value.negated() : value
}

function monthNumber(name: string, lineNumber?: number, line?: string): number {
  const month = MONTHS[name.slice(0, 3).toLowerCase()]
  if (!month) throw new CibcStatementError(`Unknown month ${name}`, lineNumber, line)
  return month
}

const pad = (n: number) => String(n).padStart(2, '0')

interface Columns {
  descriptionStart: number
  withdrawalsStart: number
  edges: { withdrawals: number; deposits: number; balance: number }
}

function columnsFrom(header: string): Columns {
  const at = (label: string) => header.indexOf(label)
  return {
    descriptionStart: at('Description'),
    withdrawalsStart: at('Withdrawals ($)'),
    edges: {
      withdrawals: at('Withdrawals ($)') + 'Withdrawals ($)'.length,
      deposits: at('Deposits ($)') + 'Deposits ($)'.length,
      balance: at('Balance ($)') + 'Balance ($)'.length,
    },
  }
}

type Column = keyof Columns['edges']

interface Token {
  column: Column
  value: Prisma.Decimal
  start: number
}

function amountTokens(line: string, columns: Columns, lineNumber: number): Token[] {
  const tokens: Token[] = []
  for (const match of line.matchAll(AMOUNT_TOKEN)) {
    const start = match.index
    const end = start + match[0].length
    if (end <= columns.withdrawalsStart) continue // part of the description
    let column: Column = 'withdrawals'
    let best = Infinity
    for (const [name, edge] of Object.entries(columns.edges) as [Column, number][]) {
      const distance = Math.abs(edge - end)
      if (distance < best) {
        best = distance
        column = name
      }
    }
    tokens.push({ column, value: money(match[0], lineNumber, line), start })
  }
  return tokens
}

/** Keeps the counterparty lines; reference-number-only lines are noise. */
function cleanDescription(lines: string[]): string {
  const [first = '', ...rest] = lines
  const counterparty = rest.filter((l) => !/^[\d\s-]+$/.test(l))
  if (counterparty.length > 0) return counterparty.join(' ')
  return first.replace(/(\s+\d{6,})+$/, '').trim()
}

interface Pending {
  date: string
  amount: Prisma.Decimal
  lines: string[]
  runningBalance: Prisma.Decimal
}

/** Parses one statement's `pdftotext -layout` output and reconciles it. */
export function parseCibcStatement(text: string): CibcStatement {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')

  let period:
    | { startMonth: number; startDay: number; endMonth: number; endDay: number; year: number }
    | undefined
  let opening: Prisma.Decimal | undefined
  let withdrawalsTotal: Prisma.Decimal | undefined
  let depositsTotal: Prisma.Decimal | undefined
  let closing: Prisma.Decimal | undefined
  let pendingClosingValue: Prisma.Decimal | undefined

  let columns: Columns | undefined
  let currentDate: string | undefined
  let running: Prisma.Decimal | undefined
  let current: Pending | undefined
  let closed = false
  let withdrawalsSeen = new Prisma.Decimal(0)
  let depositsSeen = new Prisma.Decimal(0)
  const pending: Pending[] = []

  const yearFor = (month: number) => {
    if (!period) throw new CibcStatementError('Transaction before the statement period')
    // A period that runs Dec to Jan puts its December rows in the prior year.
    return period.startMonth > period.endMonth && month >= period.startMonth
      ? period.year - 1
      : period.year
  }

  const flush = () => {
    if (current) pending.push(current)
    current = undefined
  }

  for (const [i, raw] of lines.entries()) {
    const lineNumber = i + 1
    let line = raw
    if (line.includes('\f')) {
      // New page: its own header sets the columns again.
      flush()
      columns = undefined
      line = line.slice(line.lastIndexOf('\f') + 1)
    }
    if (closed) continue

    if (!period) {
      const m = PERIOD.exec(line)
      if (m) {
        period = {
          startMonth: monthNumber(m[1] ?? '', lineNumber, line),
          startDay: Number(m[2] ?? ''),
          endMonth: monthNumber(m[3] ?? '', lineNumber, line),
          endDay: Number(m[4] ?? ''),
          year: Number(m[5] ?? ''),
        }
        continue
      }
    }

    if (!columns) {
      let m: RegExpExecArray | null
      if ((m = OPENING_SUMMARY.exec(line))) opening = money(m[1] ?? '', lineNumber, line)
      else if ((m = WITHDRAWALS_SUMMARY.exec(line)))
        withdrawalsTotal = money(m[1] ?? '', lineNumber, line)
      else if ((m = DEPOSITS_SUMMARY.exec(line)))
        depositsTotal = money(m[1] ?? '', lineNumber, line)
      else if ((m = CLOSING_SUMMARY_VALUE.exec(line)))
        pendingClosingValue = money(m[1] ?? '', lineNumber, line)
      else if (CLOSING_SUMMARY_LABEL.test(line) && pendingClosingValue)
        closing = pendingClosingValue
      else if (TABLE_HEADER.test(line)) columns = columnsFrom(line)
      continue
    }

    if (PAGE_END.test(line)) {
      flush()
      columns = undefined
      continue
    }
    if (line.trim() === '') continue

    const rawDate = ROW_DATE.exec(line)
    const dateMatch = rawDate && rawDate[0].length <= columns.descriptionStart ? rawDate : null
    if (dateMatch) {
      const month = monthNumber(dateMatch[2] ?? '', lineNumber, line)
      currentDate = `${yearFor(month)}-${pad(month)}-${pad(Number(dateMatch[3] ?? ''))}`
    }

    const tokens = amountTokens(line, columns, lineNumber)
    const firstTokenStart = tokens[0]?.start ?? line.length
    const body = line
      .slice(dateMatch ? (dateMatch[0] ?? '').length : 0, firstTokenStart)
      .trim()
      .replace(/\s+/g, ' ')
    const balanceTokens = tokens.filter((t) => t.column === 'balance')
    const moves = tokens.filter((t) => t.column !== 'balance')
    if (balanceTokens.length > 1 || moves.length > 1) {
      throw new CibcStatementError('More than one amount in a column on one line', lineNumber, line)
    }
    const balance = balanceTokens[0]?.value

    if (/^Opening balance$/i.test(body)) {
      if (!balance)
        throw new CibcStatementError('Opening balance row has no balance', lineNumber, line)
      if (opening && !balance.equals(opening)) {
        throw new CibcStatementError(
          'Opening balance row does not match the summary',
          lineNumber,
          line
        )
      }
      opening ??= balance
      running = balance
      continue
    }
    if (/^Balance forward$/i.test(body)) {
      flush()
      if (!balance || !running || !balance.equals(running)) {
        throw new CibcStatementError(
          'Balance forward does not match the running balance',
          lineNumber,
          line
        )
      }
      continue
    }
    if (/^Closing balance$/i.test(body)) {
      flush()
      if (!balance || !running || !balance.equals(running)) {
        throw new CibcStatementError(
          'Closing balance row does not match the running balance',
          lineNumber,
          line
        )
      }
      if (closing && !balance.equals(closing)) {
        throw new CibcStatementError(
          'Closing balance row does not match the summary',
          lineNumber,
          line
        )
      }
      closing ??= balance
      closed = true
      continue
    }

    if (tokens.length === 0) {
      // Continuation of the previous row's description.
      if (!current)
        throw new CibcStatementError('Description line with no row above it', lineNumber, line)
      current.lines.push(body)
      continue
    }

    // A new transaction row.
    flush()
    if (!currentDate) throw new CibcStatementError('Row before any date', lineNumber, line)
    if (!running) throw new CibcStatementError('Row before the opening balance', lineNumber, line)
    let amount: Prisma.Decimal
    const move = moves[0]
    if (move) {
      if (move.value.isNegative())
        throw new CibcStatementError('Signed amount in a money column', lineNumber, line)
      amount = move.column === 'withdrawals' ? move.value.negated() : move.value
    } else {
      // Only a balance changed: the amount is implied by the difference.
      amount = balance!.minus(running)
      if (amount.isZero()) continue
    }
    if (amount.isNegative()) withdrawalsSeen = withdrawalsSeen.plus(amount.negated())
    else depositsSeen = depositsSeen.plus(amount)
    running = running.plus(amount)
    if (balance && !balance.equals(running)) {
      throw new CibcStatementError(
        'Running balance is not the previous balance plus this row',
        lineNumber,
        line
      )
    }
    current = { date: currentDate, amount, lines: [body], runningBalance: running }
  }
  flush()

  if (!period) throw new CibcStatementError('No statement period found')
  if (!opening) throw new CibcStatementError('No opening balance found')
  if (!closing || !closed) throw new CibcStatementError('No closing balance row found')
  if (!withdrawalsTotal || !depositsTotal)
    throw new CibcStatementError('No withdrawals or deposits summary found')
  if (!withdrawalsSeen.equals(withdrawalsTotal)) {
    throw new CibcStatementError('Withdrawals column does not sum to the summary total')
  }
  if (!depositsSeen.equals(depositsTotal)) {
    throw new CibcStatementError('Deposits column does not sum to the summary total')
  }
  if (!opening.minus(withdrawalsTotal).plus(depositsTotal).equals(closing)) {
    throw new CibcStatementError('Opening minus withdrawals plus deposits does not equal closing')
  }

  const startYear = period.startMonth > period.endMonth ? period.year - 1 : period.year
  return {
    periodStart: `${startYear}-${pad(period.startMonth)}-${pad(period.startDay)}`,
    periodEnd: `${period.year}-${pad(period.endMonth)}-${pad(period.endDay)}`,
    openingBalance: opening,
    closingBalance: closing,
    withdrawals: withdrawalsTotal,
    deposits: depositsTotal,
    rows: pending.map((p) => ({
      sourceKey: CIBC_CHEQUING_KEY,
      date: p.date,
      amount: p.amount,
      description: cleanDescription(p.lines),
      originalDescription: p.lines.join(' '),
      pending: false,
      runningBalance: p.runningBalance,
    })),
  }
}

/** The statement's rows; throws when the statement does not reconcile. */
export function parseCibcStatementText(text: string): ParsedRow[] {
  return parseCibcStatement(text).rows
}

const execFileAsync = promisify(execFile)

/** Runs `pdftotext -layout` on a statement PDF and parses the result. */
export async function readCibcStatement(path: string): Promise<CibcStatement> {
  const { stdout } = await execFileAsync('pdftotext', ['-layout', path, '-'], {
    maxBuffer: 16 * 1024 * 1024,
  })
  return parseCibcStatement(stdout)
}
