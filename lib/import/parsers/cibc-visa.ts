import { Prisma } from '@prisma/client'
import { parse } from 'csv-parse/sync'
import type { ParsedRow } from './types'

/**
 * CIBC CSV exports: `Date,Description,Debit,Credit,<card>` for the Visa and
 * `Date,Transaction,Debit,Credit` for chequing. Debit and Credit are unsigned
 * and exactly one is set per row: Debit is money out (negative), Credit is
 * money in (positive). The same shape serves both accounts, so the account key
 * is a parameter.
 */
export function parseCibcVisa(csv: string, sourceKey = 'cibc-visa'): ParsedRow[] {
  const records: string[][] = parse(csv, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
    trim: false,
  })
  const [headerRecord, ...body] = records
  if (!headerRecord) return []

  const header = headerRecord.map((h) => h.trim().toLowerCase())
  if (
    header[0] !== 'date' ||
    !['description', 'transaction'].includes(header[1] ?? '') ||
    header[2] !== 'debit' ||
    header[3] !== 'credit'
  ) {
    throw new Error(`CIBC CSV: unexpected header "${headerRecord.join(',')}"`)
  }

  return body.map((record, i) => {
    const line = i + 2
    const [rawDate = '', rawDescription = '', debit = '', credit = ''] = record
    const date = rawDate.trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error(`CIBC CSV line ${line}: bad date "${rawDate}"`)
    }
    const hasDebit = debit.trim() !== ''
    const hasCredit = credit.trim() !== ''
    if (hasDebit === hasCredit) {
      throw new Error(`CIBC CSV line ${line}: expected exactly one of Debit or Credit`)
    }
    const amount = hasDebit ? toMoney(debit, line).negated() : toMoney(credit, line)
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

function toMoney(raw: string, line: number): Prisma.Decimal {
  const cleaned = raw.replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`CIBC CSV line ${line}: bad amount "${raw}"`)
  }
  return new Prisma.Decimal(cleaned)
}
