import { Prisma } from '@prisma/client'
import { parse } from 'csv-parse/sync'
import { normaliseName } from '../normalise'
import type { ParsedRow } from './types'

/**
 * American Express Canada activity exports, one CSV per statement period:
 * `Date,Date Processed,Description,Amount`, dates like `05 Dec 2024`. Amex
 * shows charges positive and payments and credits negative (a card payment
 * from a bank account appears here as a negative amount on the same day), so
 * the sign is flipped to the ledger's money out negative, money in positive.
 * The transaction date (`Date`) is the row's date; the processed date, which
 * decides the statement a row belongs to, is kept as `postedDate`.
 */

/**
 * The alias key every Amex row carries. Stored in `account_aliases.key`, so the
 * value stays as it is: changing it would unlink accounts already mapped.
 */
export const AMEX_KEY = 'amex-cobalt'

const HEADER = ['date', 'date processed', 'description', 'amount']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function isoDate(raw: string, line: number): string {
  const m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/u.exec(raw.trim())
  const month = m ? MONTHS.indexOf(m[2]!.toLowerCase()) + 1 : 0
  if (!m || month === 0) throw new Error(`Amex CSV line ${line}: bad date "${raw}"`)
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`
}

function money(raw: string, line: number): Prisma.Decimal {
  const cleaned = raw.replace(/[$,\s]/g, '')
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`Amex CSV line ${line}: bad amount "${raw}"`)
  }
  return new Prisma.Decimal(cleaned)
}

export function parseAmex(csv: string, sourceKey = AMEX_KEY): ParsedRow[] {
  const records: string[][] = parse(csv, {
    bom: true,
    relax_column_count: false,
    skip_empty_lines: true,
  })
  const [headerRecord, ...body] = records
  if (!headerRecord) return []
  const header = headerRecord.map((h) => h.trim().toLowerCase())
  if (header.length !== HEADER.length || header.some((h, i) => h !== HEADER[i])) {
    throw new Error(`Amex CSV: unexpected header "${headerRecord.join(',')}"`)
  }
  return body.map((record, i) => {
    const line = i + 2
    const [rawDate = '', rawProcessed = '', rawDescription = '', rawAmount = ''] = record
    const charged = money(rawAmount, line)
    return {
      sourceKey,
      date: isoDate(rawDate, line),
      postedDate: isoDate(rawProcessed, line),
      amount: charged.isZero() ? charged : charged.negated(),
      description: rawDescription.replace(/\s+/g, ' ').trim(),
      originalDescription: rawDescription,
      pending: false,
    }
  })
}

/**
 * Rows of several period files as one list. Consecutive periods can share an
 * edge, so a row whose date, amount and description (the pipeline's
 * fingerprint, account aside) already came from another file is dropped; a
 * repeat inside one file is a genuine second charge and stays. Each file's
 * copies of a key are matched one for one against what earlier files had.
 */
export function mergeAmexFiles(files: readonly ParsedRow[][]): {
  rows: ParsedRow[]
  /** The rows kept from each file, in the files' order. */
  perFile: ParsedRow[][]
  dropped: number
} {
  const seen = new Map<string, number>()
  const rows: ParsedRow[] = []
  const perFile: ParsedRow[][] = []
  let dropped = 0
  const keyOf = (r: ParsedRow) =>
    [r.date, r.amount.toFixed(2), normaliseName(r.description)].join('|')
  for (const file of files) {
    const inFile = new Map<string, number>()
    const kept: ParsedRow[] = []
    for (const r of file) {
      const key = keyOf(r)
      const k = inFile.get(key) ?? 0 // copies of this key earlier in this file
      inFile.set(key, k + 1)
      if (k < (seen.get(key) ?? 0)) dropped++
      else kept.push(r)
    }
    rows.push(...kept)
    perFile.push(kept)
    for (const [key, n] of inFile) seen.set(key, Math.max(seen.get(key) ?? 0, n))
  }
  return {
    rows: rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    perFile,
    dropped,
  }
}
