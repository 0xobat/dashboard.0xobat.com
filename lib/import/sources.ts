import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ImportSource } from '@prisma/client'
import { parseMonarch } from './parsers/monarch'
import { parseCibcVisa } from './parsers/cibc-visa'
import { AMEX_KEY, mergeAmexFiles, parseAmex } from './parsers/amex'
import {
  CIBC_CHEQUING_KEY,
  readCibcStatement,
  type CibcStatement,
} from './parsers/cibc-chequing-pdf'
import {
  WS_CARD_KEY,
  parseWealthsimpleCard,
  parseWealthsimpleFilename,
  parseWealthsimpleStatement,
} from './parsers/wealthsimple'
import {
  isWealthsimpleStatementPdf,
  readWealthsimpleStatement,
  type WealthsimpleStatementValue,
} from './parsers/wealthsimple-pdf'
import type { ParsedRow } from './parsers/types'
import type { ParsedSource } from './pipeline'

/**
 * Reads a folder of exports laid out like this:
 * `monarch-transactions.csv`, `cibc-visa.csv`, `cibc-chequing.csv`, a folder
 * of Amex activity CSVs (`activity.csv`, `activity (1).csv`, …), a
 * `monthly-statements-*` folder of Wealthsimple CSVs, a folder of CIBC
 * chequing PDF statements (reconciliation only) and a folder of Wealthsimple
 * PDF statements (`<ACCOUNTNO>CAD_<YYYY-MM>_<KIND>.pdf`, balances only: they
 * are the net worth source and tell which accounts are still open).
 */

/** What the account mapper knows about one source key. */
export interface SourceKeyInfo {
  source: ImportSource
  key: string
  displayName: string
  /** Wealthsimple account number, when the key is one. */
  accountNumber?: string
  institution: 'wealthsimple' | 'cibc' | 'amex' | null
  /** Expected account shape for a new account. */
  kind: 'cash' | 'card' | 'investment' | 'debt'
  /** Balance-only account: rows used for pairing and checks, never staged. */
  balanceOnly: boolean
}

export interface WealthsimpleFile {
  filename: string
  accountNumber: string
  displayName: string
  month: string
  rows: ParsedRow[]
}

export interface ExportFolder {
  sources: ParsedSource[]
  keys: SourceKeyInfo[]
  wealthsimpleFiles: WealthsimpleFile[]
  cibcChequingCsv: ParsedRow[]
  cibcStatements: { filename: string; statement: CibcStatement }[]
  /** Wealthsimple PDF statements; the export holds them for open accounts only. */
  wealthsimplePdfs: WealthsimpleStatementValue[]
  /** Amex rows listed again by the next period's file, dropped. */
  amexOverlapDropped: number
  /** Amex rows per statement-period file, in period order, after the merge. */
  amexPeriods: { filename: string; rows: ParsedRow[] }[]
  monarchRows: ParsedRow[]
}

const AMEX_FILE = /^activity(?: \((\d+)\))?\.csv$/u
const amexIndex = (f: string) => Number(AMEX_FILE.exec(f)?.[1] ?? 0)

const read = (path: string) => readFileSync(path, 'utf8')

/** Investment (HQ…) accounts are balance-only, except a line of credit, which keeps a ledger. */
function wealthsimpleKind(accountNumber: string, displayName: string) {
  const isLineOfCredit = /line of credit/i.test(displayName)
  if (isLineOfCredit) return { kind: 'debt' as const, balanceOnly: false }
  if (accountNumber.startsWith('HQ')) return { kind: 'investment' as const, balanceOnly: true }
  return { kind: 'cash' as const, balanceOnly: false }
}

export async function readExportFolder(dir: string): Promise<ExportFolder> {
  const sources: ParsedSource[] = []
  const keys = new Map<string, SourceKeyInfo>()
  const addKey = (k: SourceKeyInfo) => {
    if (!keys.has(`${k.source}|${k.key}`)) keys.set(`${k.source}|${k.key}`, k)
  }

  let monarchRows: ParsedRow[] = []
  const monarchPath = join(dir, 'monarch-transactions.csv')
  if (existsSync(monarchPath)) {
    monarchRows = parseMonarch(read(monarchPath))
    sources.push({ source: 'monarch', filename: 'monarch-transactions.csv', rows: monarchRows })
    for (const r of monarchRows) {
      addKey({
        source: 'monarch',
        key: r.sourceKey,
        displayName: r.sourceKey,
        institution: null,
        kind: 'cash',
        balanceOnly: false,
      })
    }
  }

  const visaPath = join(dir, 'cibc-visa.csv')
  if (existsSync(visaPath)) {
    sources.push({
      source: 'cibc_visa',
      filename: 'cibc-visa.csv',
      rows: parseCibcVisa(read(visaPath)),
    })
    addKey({
      source: 'cibc_visa',
      key: 'cibc-visa',
      displayName: 'CIBC Visa',
      institution: 'cibc',
      kind: 'card',
      balanceOnly: false,
    })
  }

  let cibcChequingCsv: ParsedRow[] = []
  const chequingPath = join(dir, 'cibc-chequing.csv')
  if (existsSync(chequingPath)) {
    cibcChequingCsv = parseCibcVisa(read(chequingPath), CIBC_CHEQUING_KEY)
    sources.push({ source: 'cibc_chequing', filename: 'cibc-chequing.csv', rows: cibcChequingCsv })
    addKey({
      source: 'cibc_chequing',
      key: CIBC_CHEQUING_KEY,
      displayName: 'CIBC chequing',
      institution: 'cibc',
      kind: 'cash',
      balanceOnly: false,
    })
  }

  const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())
  const wealthsimpleFiles: WealthsimpleFile[] = []
  const cibcStatements: ExportFolder['cibcStatements'] = []
  const wealthsimplePdfs: WealthsimpleStatementValue[] = []
  let amexOverlapDropped = 0
  const amexPeriods: ExportFolder['amexPeriods'] = []
  for (const entry of entries) {
    const sub = join(dir, entry.name)
    const files = readdirSync(sub).sort()
    // Read the Wealthsimple PDFs in parallel: pdftotext dominates the run time.
    wealthsimplePdfs.push(
      ...(await Promise.all(
        files
          .filter((f) => isWealthsimpleStatementPdf(f))
          .map((f) => readWealthsimpleStatement(join(sub, f)))
      ))
    )
    // Amex activity exports, one per statement period: `activity.csv`,
    // `activity (1).csv`, … Read in period order and merged across files.
    const amexFiles = files
      .filter((f) => AMEX_FILE.test(f))
      .sort((a, b) => amexIndex(a) - amexIndex(b))
    if (amexFiles.length > 0) {
      const { rows, perFile, dropped } = mergeAmexFiles(
        amexFiles.map((f) => parseAmex(read(join(sub, f))))
      )
      amexPeriods.push(...perFile.map((r, i) => ({ filename: amexFiles[i]!, rows: r })))
      sources.push({ source: 'amex', filename: `${amexFiles.length} files`, rows })
      amexOverlapDropped += dropped
      addKey({
        source: 'amex',
        key: AMEX_KEY,
        displayName: 'American Express',
        institution: 'amex',
        kind: 'card',
        balanceOnly: false,
      })
    }
    for (const f of files) {
      if (/monthly-statement-transactions-.*CAD\.csv$/u.test(f)) {
        const name = parseWealthsimpleFilename(f)
        const rows = parseWealthsimpleStatement(read(join(sub, f)), f)
        wealthsimpleFiles.push({ filename: f, ...name, rows })
        const { kind, balanceOnly } = wealthsimpleKind(name.accountNumber, name.displayName)
        addKey({
          source: 'wealthsimple',
          key: name.accountNumber,
          displayName: name.displayName,
          accountNumber: name.accountNumber,
          institution: 'wealthsimple',
          kind,
          balanceOnly,
        })
      } else if (/^Wealthsimple-credit-card-.*\.csv$/u.test(f)) {
        sources.push({
          source: 'wealthsimple_card',
          filename: f,
          rows: parseWealthsimpleCard(read(join(sub, f))),
        })
        addKey({
          source: 'wealthsimple_card',
          key: WS_CARD_KEY,
          displayName: 'Wealthsimple credit card',
          institution: 'wealthsimple',
          kind: 'card',
          balanceOnly: false,
        })
      } else if (/\.pdf$/iu.test(f) && !isWealthsimpleStatementPdf(f)) {
        cibcStatements.push({ filename: f, statement: await readCibcStatement(join(sub, f)) })
      }
    }
  }

  const balanceOnly = new Set(
    [...keys.values()].filter((k) => k.source === 'wealthsimple' && k.balanceOnly).map((k) => k.key)
  )
  const ledgerRows = wealthsimpleFiles.filter((f) => !balanceOnly.has(f.accountNumber))
  const contextRows = wealthsimpleFiles.filter((f) => balanceOnly.has(f.accountNumber))
  if (ledgerRows.length > 0) {
    sources.push({
      source: 'wealthsimple',
      filename: `${ledgerRows.length} files`,
      rows: ledgerRows.flatMap((f) => f.rows),
    })
  }
  if (contextRows.length > 0) {
    sources.push({
      source: 'wealthsimple',
      filename: 'balance-only statements',
      rows: contextRows.flatMap((f) => f.rows),
      role: 'context',
    })
  }

  return {
    sources,
    keys: [...keys.values()],
    wealthsimpleFiles,
    cibcChequingCsv,
    cibcStatements,
    wealthsimplePdfs,
    amexOverlapDropped,
    amexPeriods,
    monarchRows,
  }
}
