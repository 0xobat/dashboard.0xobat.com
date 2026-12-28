import type { ImportSource } from '@prisma/client'
import { parseMonarch } from './parsers/monarch'
import { parseCibcVisa } from './parsers/cibc-visa'
import { mergeAmexFiles, parseAmex } from './parsers/amex'
import { CIBC_CHEQUING_KEY } from './parsers/cibc-chequing-pdf'
import {
  parseWealthsimpleCard,
  parseWealthsimpleFilename,
  parseWealthsimpleStatement,
} from './parsers/wealthsimple'
import { GENERIC_NEEDS, genericColumns, genericHeader, parseGeneric } from './parsers/generic'
import type { ParsedRow } from './parsers/types'
import { fingerprint, type ParsedSource } from './pipeline'

/**
 * Settings › Import uploads: detects which known export format a CSV is from
 * its header, parses it with that source's parser and groups the files into
 * the `ParsedSource`s `stageFiles` takes. A file no known format claims is
 * read as a generic CSV when its header names the columns one needs. Pure
 * apart from the parsers.
 */

export interface UploadFile {
  filename: string
  text: string
}

export interface DetectedUpload {
  source: ImportSource
  filename: string
  rows: ParsedRow[]
  /** Balance-only statements (investment accounts) are read for pairing only. */
  role: 'ledger' | 'context'
}

/** The header row's cells, lowercased, without quotes or a BOM. */
function headerCells(text: string): string[] {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? ''
  return first.split(',').map((c) => c.trim().replace(/^"|"$/g, '').trim().toLowerCase())
}

const startsWith = (cells: string[], expected: string[]) => expected.every((e, i) => cells[i] === e)

/** Investment (HQ…) statements are balance-only, except the line of credit (same rule as the folder import). */
function wealthsimpleRole(filename: string): 'ledger' | 'context' {
  const { accountNumber, displayName } = parseWealthsimpleFilename(filename)
  if (/line of credit/i.test(displayName)) return 'ledger'
  return accountNumber.startsWith('HQ') ? 'context' : 'ledger'
}

const CIBC_VISA_KEY = 'cibc-visa'

export interface DetectOptions {
  /**
   * Whether the user already maps this source's fixed account key. The two
   * CIBC formats have plain headers ("Date, Description, Debit, Credit") that
   * other banks share, and each files every row under one fixed key. When the
   * answer is no, such a file is read as a generic CSV instead, keyed by its
   * file name, so two banks' files never collapse into one account. Omitted
   * (the folder import, tests): the CIBC parsers always claim their headers.
   */
  fixedKeyMapped?: (source: ImportSource, key: string) => boolean
}

/** Detects and parses one file. Throws, naming the file, on an unknown format or a parse error. */
export function detectUpload(file: UploadFile, options: DetectOptions = {}): DetectedUpload {
  const cells = headerCells(file.text)
  const base = file.filename.split(/[\\/]/).pop() ?? file.filename
  const generic = () => genericColumns(genericHeader(file.text)).ok
  const claims = (source: ImportSource, key: string) =>
    !options.fixedKeyMapped || options.fixedKeyMapped(source, key) || !generic()
  try {
    if (startsWith(cells, ['date', 'merchant', 'category', 'account'])) {
      return { source: 'monarch', filename: base, rows: parseMonarch(file.text), role: 'ledger' }
    }
    if (
      startsWith(cells, ['date', 'description', 'debit', 'credit']) &&
      claims('cibc_visa', CIBC_VISA_KEY)
    ) {
      return { source: 'cibc_visa', filename: base, rows: parseCibcVisa(file.text), role: 'ledger' }
    }
    if (
      startsWith(cells, ['date', 'transaction', 'debit', 'credit']) &&
      claims('cibc_chequing', CIBC_CHEQUING_KEY)
    ) {
      return {
        source: 'cibc_chequing',
        filename: base,
        rows: parseCibcVisa(file.text, CIBC_CHEQUING_KEY),
        role: 'ledger',
      }
    }
    if (startsWith(cells, ['date', 'date processed', 'description', 'amount'])) {
      return { source: 'amex', filename: base, rows: parseAmex(file.text), role: 'ledger' }
    }
    if (startsWith(cells, ['transaction_date', 'post_date', 'type', 'details', 'amount'])) {
      return {
        source: 'wealthsimple_card',
        filename: base,
        rows: parseWealthsimpleCard(file.text),
        role: 'ledger',
      }
    }
    if (startsWith(cells, ['date', 'transaction', 'description', 'amount', 'balance'])) {
      return {
        source: 'wealthsimple',
        filename: base,
        rows: parseWealthsimpleStatement(file.text, base),
        role: wealthsimpleRole(base),
      }
    }
    // No known format claims the header: any other bank's CSV, by column name.
    if (generic()) {
      return {
        source: 'generic_csv',
        filename: base,
        rows: parseGeneric(file.text, base),
        role: 'ledger',
      }
    }
  } catch (e) {
    throw new Error(`${base}: ${e instanceof Error ? e.message : 'could not be read'}`)
  }
  throw new Error(`${base}: not a known export format; ${GENERIC_NEEDS}`)
}

/** Groups detected files into one `ParsedSource` per source and role, as `stageFiles` expects. */
export function toParsedSources(files: readonly DetectedUpload[]): ParsedSource[] {
  const groups = new Map<string, DetectedUpload[]>()
  for (const f of files) {
    const k = `${f.source}|${f.role}`
    groups.set(k, [...(groups.get(k) ?? []), f])
  }
  return [...groups.values()].map((group) => {
    const first = group[0]!
    return {
      source: first.source,
      filename: group.length === 1 ? first.filename : `${group.length} files`,
      // Amex period files can list an edge row twice; merge them as the folder import does.
      rows:
        first.source === 'amex'
          ? mergeAmexFiles(group.map((f) => f.rows)).rows
          : group.flatMap((f) => f.rows),
      role: first.role,
    }
  })
}

/**
 * Removes rows already in the ledger so a re-upload stages only what is new.
 * `known` counts the fingerprints of existing rows; each known copy cancels one
 * uploaded row with the same fingerprint, so a genuine repeat inside the new
 * file (two identical purchases on one day) still comes through. Rows whose
 * key maps to no account are kept for the pipeline to report as unmapped.
 */
export function dropKnownRows(
  sources: readonly ParsedSource[],
  accountFor: (source: ImportSource, key: string) => string | undefined,
  known: ReadonlyMap<string, number>
): { sources: ParsedSource[]; skipped: number } {
  const remaining = new Map(known)
  let skipped = 0
  const out = sources.map((s) => {
    if (s.role === 'context') return s
    const rows = s.rows.filter((row) => {
      const accountId = accountFor(s.source, row.sourceKey)
      if (!accountId) return true
      const fp = fingerprint(row, accountId)
      const left = remaining.get(fp) ?? 0
      if (left <= 0) return true
      remaining.set(fp, left - 1)
      skipped++
      return false
    })
    return { ...s, rows }
  })
  return { sources: out, skipped }
}

/**
 * Removes rows dated after their account's cutover on accounts Plaid keeps
 * live (Plaid owns every day after the cutover). Plaid's
 * descriptions differ from the bank files', so fingerprints would not catch
 * these and they would double-count once published. `cutoverOf` returns the
 * cutover (YYYY-MM-DD) only for Plaid-linked accounts.
 */
export function dropAfterCutover(
  sources: readonly ParsedSource[],
  accountFor: (source: ImportSource, key: string) => string | undefined,
  cutoverOf: (accountId: string) => string | undefined
): { sources: ParsedSource[]; afterCutover: number } {
  let afterCutover = 0
  const out = sources.map((s) => {
    if (s.role === 'context') return s
    const rows = s.rows.filter((row) => {
      const accountId = accountFor(s.source, row.sourceKey)
      const cutover = accountId ? cutoverOf(accountId) : undefined
      if (!cutover || row.date <= cutover) return true
      afterCutover++
      return false
    })
    return { ...s, rows }
  })
  return { sources: out, afterCutover }
}
