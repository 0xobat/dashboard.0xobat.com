import { Prisma } from '@prisma/client'
import { parse } from 'csv-parse/sync'
import type { ParsedRow } from './types'

const REQUIRED_COLUMNS = [
  'Date',
  'Merchant',
  'Category',
  'Account',
  'Original Statement',
  'Amount',
  'Pending',
  'Id',
] as const

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT_RE = /^-?\d+(\.\d+)?$/

/**
 * Normalises a name for matching: NFKC, case-fold, drop apostrophes, turn
 * emoji and other punctuation into spaces, collapse whitespace, trim.
 * `"Food, Drinks  & Snacks "` → `"food drinks snacks"`.
 */
export function normaliseName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Trims and collapses inner whitespace, keeping case and emoji (for display names). */
function tidy(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

/**
 * Parses Monarch's transaction export (`Date,Merchant,Category,Account,…,Id`).
 * Amounts are already signed (out negative). The source key is the normalised
 * `Account` column. Throws on a missing column or a malformed date or amount,
 * naming the CSV line.
 */
export function parseMonarch(csv: string): ParsedRow[] {
  const records = parse(csv, {
    bom: true,
    columns: (header: string[]) => header.map((h) => h.trim()),
    skip_empty_lines: true,
    relax_column_count: false,
    info: true,
  }) as { record: Record<string, string>; info: { lines: number } }[]

  const first = records[0]
  if (!first) return []

  const columns = Object.keys(first.record)
  const missing = REQUIRED_COLUMNS.filter((c) => !columns.includes(c))
  if (missing.length > 0) {
    throw new Error(`Monarch CSV is missing column(s): ${missing.join(', ')}`)
  }

  return records.map(({ record: raw, info }) => {
    const line = info.lines
    const record = (column: (typeof REQUIRED_COLUMNS)[number]) => raw[column] ?? ''
    const date = record('Date').trim()
    if (!DATE_RE.test(date)) {
      throw new Error(`Monarch CSV line ${line}: bad date "${record('Date')}"`)
    }
    const rawAmount = record('Amount').trim().replace(/,/g, '')
    if (!AMOUNT_RE.test(rawAmount)) {
      throw new Error(`Monarch CSV line ${line}: bad amount "${record('Amount')}"`)
    }
    const sourceKey = normaliseName(record('Account'))
    if (!sourceKey) {
      throw new Error(`Monarch CSV line ${line}: empty account`)
    }

    const merchant = tidy(record('Merchant'))
    const original = tidy(record('Original Statement'))
    const category = tidy(record('Category'))
    const id = record('Id').trim()

    const row: ParsedRow = {
      sourceKey,
      date,
      amount: new Prisma.Decimal(rawAmount),
      description: merchant || original,
      originalDescription: original || merchant,
      pending: record('Pending').trim().toLowerCase() === 'true',
    }
    if (id) row.externalId = id
    if (category) row.categoryName = category
    return row
  })
}
