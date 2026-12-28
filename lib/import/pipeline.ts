import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { CategorySource, ImportSource, PrismaClient } from '@prisma/client'
import { normaliseName } from './normalise'
import type { ParsedRow } from './parsers/types'
import { firstMatchingRule, type MatchableRule } from './rules'
import { usableRules } from '../finance/category-resolve'

/**
 * Import staging pipeline.
 *
 * Pure helpers first (fingerprint, duplicates, transfer pairing, category
 * donation), then the database steps: `stageFiles` writes one STAGED batch per
 * source, `publishBatch` / `discardBatch` move a batch on. Staged rows are
 * invisible to every report until published (`countedInReports`).
 */

export const DUPLICATE_FLAG = 'DUPLICATE'
/**
 * Marks a row the importer paired with its other half (Transfer, Investments
 * or Credit Card Payment). Not a review item: it stops a later "apply rule to
 * past transactions" from re-filing one half of a pair as spending.
 */
export const PAIRED_FLAG = 'PAIRED'
/** Review flags that put a row in the review queue. */
export const REVIEW_FLAGS = [DUPLICATE_FLAG]

const DAY_MS = 86_400_000

export function daysBetween(a: string, b: string): number {
  return Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS)
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Account, date, amount (to the cent) and normalised description, hashed. */
export function fingerprint(
  row: Pick<ParsedRow, 'date' | 'amount' | 'description'>,
  accountId: string
): string {
  const key = [accountId, row.date, row.amount.toFixed(2), normaliseName(row.description)].join('|')
  return createHash('sha256').update(key).digest('hex')
}

export interface DuplicateCandidate {
  fingerprint: string
  reviewFlags: string[]
  runningBalance?: Prisma.Decimal
}

/**
 * Flags every row after the first with the same fingerprint as DUPLICATE.
 * Nothing is dropped. Two rows that both carry a running balance and whose
 * balances differ are provably separate transactions, so they are not flagged.
 */
export function flagDuplicates<T extends DuplicateCandidate>(rows: readonly T[]): T[] {
  const seen = new Map<string, (Prisma.Decimal | undefined)[]>()
  return rows.map((row) => {
    const earlier = seen.get(row.fingerprint) ?? []
    seen.set(row.fingerprint, [...earlier, row.runningBalance])
    const duplicate = earlier.some(
      (bal) => !bal || !row.runningBalance || bal.equals(row.runningBalance)
    )
    if (!duplicate || row.reviewFlags.includes(DUPLICATE_FLAG)) return row
    return { ...row, reviewFlags: [...row.reviewFlags, DUPLICATE_FLAG] }
  })
}

/** How an own account takes part in transfers. */
export type AccountKind = 'cash' | 'card' | 'investment' | 'debt'

export type TransferKind = 'TRANSFER' | 'INVESTMENTS' | 'CREDIT_CARD_PAYMENT'

export interface PairableRow {
  accountId: string
  date: string
  amount: Prisma.Decimal
}

export interface TransferPair {
  /** Index of the other half of the pair. */
  partner: number
  kind: TransferKind
}

function transferKind(fromKind: AccountKind, toKind: AccountKind): TransferKind {
  if (fromKind === 'card' || toKind === 'card') return 'CREDIT_CARD_PAYMENT'
  if (toKind === 'investment' && fromKind !== 'investment') return 'INVESTMENTS'
  return 'TRANSFER'
}

/**
 * Pairs money leaving one own account with the same amount arriving in another
 * within 3 days, closest dates first, each row used once. Card payments are
 * Credit Card Payment (the card side must be money in), cash into an
 * investment account is Investments, anything else between own accounts is
 * Transfer. Two investment-account rows are never paired with each other.
 */
export function pairTransfers(
  rows: readonly PairableRow[],
  accounts: ReadonlyMap<string, AccountKind>,
  maxDays = 3
): (TransferPair | null)[] {
  const byAmount = new Map<string, number[]>()
  rows.forEach((row, i) => {
    if (row.amount.isZero() || !accounts.has(row.accountId)) return
    const key = row.amount.abs().toFixed(2)
    byAmount.set(key, [...(byAmount.get(key) ?? []), i])
  })

  const candidates: { out: number; in: number; days: number }[] = []
  for (const indices of byAmount.values()) {
    const outs = indices.filter((i) => rows[i]!.amount.isNegative())
    const ins = indices.filter((i) => !rows[i]!.amount.isNegative())
    for (const o of outs) {
      for (const n of ins) {
        const from = rows[o]!
        const to = rows[n]!
        if (from.accountId === to.accountId) continue
        const fromKind = accounts.get(from.accountId)!
        const toKind = accounts.get(to.accountId)!
        if (fromKind === 'investment' && toKind === 'investment') continue
        if (fromKind === 'card' && toKind === 'card') continue
        if (fromKind === 'card') continue // money out of a card is a purchase, not a payment
        const days = daysBetween(from.date, to.date)
        if (days <= maxDays) candidates.push({ out: o, in: n, days })
      }
    }
  }
  candidates.sort((a, b) => a.days - b.days || a.out - b.out || a.in - b.in)

  const result: (TransferPair | null)[] = rows.map(() => null)
  for (const c of candidates) {
    if (result[c.out] || result[c.in]) continue
    const kind = transferKind(
      accounts.get(rows[c.out]!.accountId)!,
      accounts.get(rows[c.in]!.accountId)!
    )
    result[c.out] = { partner: c.in, kind }
    result[c.in] = { partner: c.out, kind }
  }
  return result
}

/**
 * For each bank row, the index of the Monarch row it takes its category from
 * (same account, same amount, dates within ±2 days), or null. One to one,
 * closest dates first.
 *
 * `siblings` lists, per account a Monarch account maps to, every account that
 * Monarch account may stand for: one Monarch account can span two bank
 * accounts (an account replaced by a new one under the same name), and then
 * each Monarch row donates to whichever of them has the matching row.
 */
export function donateCategories(
  bankRows: readonly PairableRow[],
  monarchRows: readonly PairableRow[],
  maxDays = 2,
  siblings?: ReadonlyMap<string, readonly string[]>
): (number | null)[] {
  const index = new Map<string, number[]>()
  monarchRows.forEach((row, i) => {
    const accounts = new Set([row.accountId, ...(siblings?.get(row.accountId) ?? [])])
    for (const accountId of accounts) {
      const key = `${accountId}|${row.amount.toFixed(2)}`
      index.set(key, [...(index.get(key) ?? []), i])
    }
  })
  const candidates: { bank: number; monarch: number; days: number }[] = []
  bankRows.forEach((row, b) => {
    for (const m of index.get(`${row.accountId}|${row.amount.toFixed(2)}`) ?? []) {
      const days = daysBetween(row.date, monarchRows[m]!.date)
      if (days <= maxDays) candidates.push({ bank: b, monarch: m, days })
    }
  })
  candidates.sort((a, b) => a.days - b.days || a.bank - b.bank || a.monarch - b.monarch)
  const result: (number | null)[] = bankRows.map(() => null)
  const used = new Set<number>()
  for (const c of candidates) {
    if (result[c.bank] !== null || used.has(c.monarch)) continue
    result[c.bank] = c.monarch
    used.add(c.monarch)
  }
  return result
}

// ---------------------------------------------------------------------------
// Staging
// ---------------------------------------------------------------------------

/** One parsed export. `context` rows are read for transfer pairing only and never staged. */
export interface ParsedSource {
  source: ImportSource
  filename: string
  rows: ParsedRow[]
  role?: 'ledger' | 'context'
}

/**
 * A Monarch row still pending: Monarch keeps it pending under the day it was
 * authorised, and the posted charge arrives later (through Plaid after the
 * cutover), so it is never imported.
 */
export function isPendingMonarchRow(
  source: ImportSource,
  row: Pick<ParsedRow, 'pending'>
): boolean {
  return source === 'monarch' && row.pending
}

/** A client or an open transaction: `stageFiles` joins the caller's transaction when given one. */
export type ImportDb = PrismaClient | Prisma.TransactionClient

/** Staging a whole export writes tens of thousands of rows in one transaction. */
const STAGE_TIMEOUT_MS = 120_000

/**
 * Runs `fn` in one transaction: a new one on a client, or the caller's when
 * `db` is already a transaction, so a failure leaves nothing half written.
 */
export async function inTransaction<T>(
  db: ImportDb,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  timeout = STAGE_TIMEOUT_MS
): Promise<T> {
  if ('$transaction' in db) return db.$transaction(fn, { timeout, maxWait: 10_000 })
  return fn(db)
}

/** Postgres advisory lock key for one user's imports. */
export const importLockKey = (userId: string) => `import:${userId}`

/**
 * Runs `fn` in one transaction holding the user's import lock
 * (`pg_advisory_xact_lock`, released at commit or rollback). Two uploads from
 * separate tabs then run one after the other: the second reads the rows the
 * first staged and skips them, instead of both staging the same rows.
 */
export async function withImportLock<T>(
  db: PrismaClient,
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${importLockKey(userId)}))`
      return fn(tx)
    },
    { timeout: STAGE_TIMEOUT_MS, maxWait: 10_000 }
  )
}

export interface StageOptions {
  db: ImportDb
  userId: string
  sources: readonly ParsedSource[]
  /** YYYY-MM-DD; rows dated before it are not imported. */
  since?: string
  /** Accounts a Monarch account may also stand for (see donateCategories). */
  donorSiblings?: ReadonlyMap<string, readonly string[]>
}

export type CategorisedBy = 'monarch' | 'donor' | 'transfer' | 'rule' | 'review'

export interface SourceStats {
  source: ImportSource
  files: number
  rows: number
  byMonth: Record<string, number>
  duplicates: number
  transfers: Record<TransferKind, number>
  categorisedBy: Record<CategorisedBy, number>
  /** Monarch only: rows that donated a category instead of being imported. */
  donorRows?: number
  /** Monarch rows skipped because Monarch still had them as pending. */
  pendingRows?: number
  /** Monarch only: rows on balance-only accounts, not imported. */
  balanceOnlyRows?: number
}

export interface StageReport {
  since: string | null
  sources: SourceStats[]
  unmapped: { source: ImportSource; key: string; rows: number }[]
  /** Last date each account's file covers, for its cutover. */
  coverage: Record<string, string>
}

export interface StagedBatch {
  id: string
  source: ImportSource
  rowCount: number
  duplicateCount: number
}

interface WorkRow extends ParsedRow {
  accountId: string
  source: ImportSource
  staged: boolean
  fingerprint: string
  reviewFlags: string[]
  categoryId: string | null
  categorySource: CategorySource | null
  categorisedBy: CategorisedBy
  isTransfer: boolean
}

function emptyStats(source: ImportSource): SourceStats {
  return {
    source,
    files: 0,
    rows: 0,
    byMonth: {},
    duplicates: 0,
    transfers: { TRANSFER: 0, INVESTMENTS: 0, CREDIT_CARD_PAYMENT: 0 },
    categorisedBy: { monarch: 0, donor: 0, transfer: 0, rule: 0, review: 0 },
  }
}

const TRANSFER_CATEGORY: Record<TransferKind, { name: string; isTransfer: boolean }> = {
  TRANSFER: { name: 'Transfer', isTransfer: true },
  INVESTMENTS: { name: 'Investments', isTransfer: false },
  CREDIT_CARD_PAYMENT: { name: 'Credit Card Payment', isTransfer: true },
}

/**
 * Parses nothing: takes parsed sources, maps every row to an account through
 * `account_aliases`, fingerprints, flags duplicates, pairs transfers, takes
 * Monarch categories (donor), applies rules, and writes one STAGED batch per
 * source. Monarch rows become ledger rows only for accounts no bank file
 * covers and that are not balance-only (INVESTMENT) accounts.
 */
export async function stageFiles(
  opts: StageOptions
): Promise<{ batches: StagedBatch[]; report: StageReport }> {
  const { db, userId } = opts
  const since = opts.since ?? null

  const [accounts, aliases, categories, rules] = await Promise.all([
    db.account.findMany({ where: { userId } }),
    db.accountAlias.findMany({ where: { userId, account: { userId } } }),
    db.category.findMany({ where: { userId, isActive: true } }),
    db.categorizationRule.findMany({
      where: { userId, isActive: true, category: { isActive: true } },
    }),
  ])
  const aliasMap = new Map(aliases.map((a) => [`${a.source}|${a.key}`, a.accountId]))
  const accountById = new Map(accounts.map((a) => [a.id, a]))
  const categoryByName = new Map<string, string>()
  for (const c of [...categories].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const key = normaliseName(c.name)
    if (!categoryByName.has(key)) categoryByName.set(key, c.id)
  }
  // A row filed under a TRANSFER-type category is a transfer, however it got
  // there (Monarch, a donor, a rule), same as applyRuleToPast.
  const transferCategoryIds = new Set(
    categories.filter((c) => c.type === 'TRANSFER').map((c) => c.id)
  )
  const categoryId = (name: string | undefined): string | null => {
    if (!name) return null
    const key = normaliseName(name)
    if (!key || key === 'uncategorized') return null
    return categoryByName.get(key) ?? null
  }

  const bankCovered = new Set(aliases.filter((a) => a.source !== 'monarch').map((a) => a.accountId))
  const stats = new Map<ImportSource, SourceStats>()
  const statsFor = (s: ImportSource) => {
    const existing = stats.get(s)
    if (existing) return existing
    const created = emptyStats(s)
    stats.set(s, created)
    return created
  }
  const unmapped = new Map<string, { source: ImportSource; key: string; rows: number }>()
  const coverage: Record<string, string> = {}

  const work: WorkRow[] = []
  const donors: WorkRow[] = []
  const contextAccounts = new Set<string>()

  for (const file of opts.sources) {
    const st = statsFor(file.source)
    if (file.role !== 'context') st.files++
    for (const row of file.rows) {
      if (since && row.date < since) continue
      // A Monarch row still pending posts later under its own date (and comes
      // back through Plaid), so importing it would count the charge twice.
      if (isPendingMonarchRow(file.source, row)) {
        st.pendingRows = (st.pendingRows ?? 0) + 1
        continue
      }
      const accountId = aliasMap.get(`${file.source}|${row.sourceKey}`)
      if (!accountId) {
        const k = `${file.source}|${row.sourceKey}`
        const u = unmapped.get(k) ?? { source: file.source, key: row.sourceKey, rows: 0 }
        u.rows++
        unmapped.set(k, u)
        continue
      }
      const base: WorkRow = {
        ...row,
        accountId,
        source: file.source,
        staged: file.role !== 'context',
        fingerprint: fingerprint(row, accountId),
        reviewFlags: [],
        categoryId: null,
        categorySource: null,
        categorisedBy: 'review',
        isTransfer: false,
      }
      if (file.role === 'context') {
        contextAccounts.add(accountId)
        work.push(base)
        continue
      }
      if (file.source === 'monarch') {
        if (bankCovered.has(accountId)) {
          donors.push(base)
          st.donorRows = (st.donorRows ?? 0) + 1
          continue
        }
        if (accountById.get(accountId)?.type === 'INVESTMENT') {
          st.balanceOnlyRows = (st.balanceOnlyRows ?? 0) + 1
          continue
        }
      }
      if (!coverage[accountId] || coverage[accountId]! < row.date) coverage[accountId] = row.date
      work.push(base)
    }
  }

  // Duplicates, per batch (source).
  const bySource = new Map<ImportSource, number[]>()
  work.forEach((r, i) => {
    if (!r.staged) return
    bySource.set(r.source, [...(bySource.get(r.source) ?? []), i])
  })
  for (const indices of bySource.values()) {
    const flagged = flagDuplicates(indices.map((i) => work[i]!))
    flagged.forEach((r, k) => (work[indices[k]!] = r))
  }

  // Transfers between own accounts.
  const ledgerAccounts = new Set(work.filter((r) => r.staged).map((r) => r.accountId))
  const kinds = new Map<string, AccountKind>()
  for (const a of accounts) {
    if (contextAccounts.has(a.id) && !ledgerAccounts.has(a.id)) kinds.set(a.id, 'investment')
    else if (a.type === 'CREDIT_CARD') kinds.set(a.id, 'card')
    else if (a.type === 'DEBT') kinds.set(a.id, 'debt')
    else if (a.type === 'INVESTMENT' && !ledgerAccounts.has(a.id)) kinds.set(a.id, 'investment')
    else kinds.set(a.id, 'cash')
  }
  const pairs = pairTransfers(work, kinds)
  pairs.forEach((pair, i) => {
    const row = work[i]!
    if (!pair || !row.staged) return
    const target = TRANSFER_CATEGORY[pair.kind]
    // Money out of an investment account into cash is a Transfer, whatever the pair is called.
    row.categoryId = categoryId(target.name)
    row.isTransfer = target.isTransfer
    row.categorySource = 'RULE'
    row.categorisedBy = 'transfer'
    if (!row.reviewFlags.includes(PAIRED_FLAG)) row.reviewFlags = [...row.reviewFlags, PAIRED_FLAG]
    statsFor(row.source).transfers[pair.kind]++
  })

  // Monarch's own rows carry their category; bank rows take a donor's.
  const open = work.filter((r) => r.staged && r.categorisedBy === 'review')
  for (const r of open.filter((r) => r.source === 'monarch')) {
    const id = categoryId(r.categoryName)
    if (id) {
      r.categoryId = id
      r.categorySource = 'IMPORT'
      r.categorisedBy = 'monarch'
      r.isTransfer = transferCategoryIds.has(id)
    }
  }
  const bank = open.filter((r) => r.source !== 'monarch')
  donateCategories(bank, donors, 2, opts.donorSiblings).forEach((m, b) => {
    if (m === null) return
    const id = categoryId(donors[m]!.categoryName)
    if (!id) return
    const row = bank[b]!
    row.categoryId = id
    row.categorySource = 'IMPORT'
    row.categorisedBy = 'donor'
    row.isTransfer = transferCategoryIds.has(id)
  })

  // Rules for whatever is left; the rest waits in the review queue.
  // A rule on a hidden category never assigns it (category-resolve).
  const matchable: MatchableRule[] = usableRules(rules, categories)
  for (const r of work) {
    if (!r.staged || r.categorisedBy !== 'review') continue
    const rule = firstMatchingRule(matchable, r)
    if (!rule) continue
    r.categoryId = rule.categoryId
    r.categorySource = 'RULE'
    r.categorisedBy = 'rule'
    r.isTransfer = transferCategoryIds.has(rule.categoryId)
  }

  // Write one batch per source. Every batch and all of its rows go in one
  // transaction, so a failed insert leaves no partial batch to publish.
  const plans: { source: ImportSource; st: SourceStats; rows: WorkRow[] }[] = []
  for (const [source, st] of stats) {
    const rows = work.filter((r) => r.staged && r.source === source)
    for (const r of rows) {
      st.rows++
      const month = r.date.slice(0, 7)
      st.byMonth[month] = (st.byMonth[month] ?? 0) + 1
      if (r.reviewFlags.includes(DUPLICATE_FLAG)) st.duplicates++
      st.categorisedBy[r.categorisedBy]++
    }
    if (rows.length > 0) plans.push({ source, st, rows })
  }
  const batches = await inTransaction(db, async (tx) => {
    const written: StagedBatch[] = []
    for (const { source, st, rows } of plans) {
      const files = opts.sources.filter((f) => f.source === source && f.role !== 'context')
      const accountIds = [...new Set(rows.map((r) => r.accountId))]
      const batch = await tx.importBatch.create({
        data: {
          userId,
          source,
          status: 'STAGED',
          accountId: accountIds.length === 1 ? accountIds[0]! : null,
          filename: (files.length === 1 ? files[0]!.filename : `${files.length} files`).slice(
            0,
            255
          ),
          rowCount: rows.length,
          duplicateCount: st.duplicates,
          stats: st as unknown as Prisma.InputJsonValue,
        },
      })
      const data: Prisma.TransactionCreateManyInput[] = rows.map((r) => ({
        userId,
        accountId: r.accountId,
        date: new Date(`${r.date}T00:00:00Z`),
        description: (r.description || r.originalDescription).slice(0, 500),
        originalDescription: r.originalDescription.slice(0, 500),
        amount: r.amount,
        categoryId: r.categoryId,
        categorySource: r.categorySource,
        isTransfer: r.isTransfer,
        isPending: r.pending,
        importBatchId: batch.id,
        source: 'CSV',
        fingerprint: r.fingerprint,
        externalId: r.externalId ?? null,
        reviewFlags: r.reviewFlags,
      }))
      for (let i = 0; i < data.length; i += 1000) {
        await tx.transaction.createMany({ data: data.slice(i, i + 1000) })
      }
      written.push({ id: batch.id, source, rowCount: rows.length, duplicateCount: st.duplicates })
    }
    return written
  })

  return {
    batches,
    report: {
      since,
      sources: [...stats.values()],
      unmapped: [...unmapped.values()],
      coverage,
    },
  }
}

/** Makes a STAGED batch count in reports. */
export async function publishBatch(
  id: string,
  db: Pick<PrismaClient, 'importBatch'>
): Promise<void> {
  const { count } = await db.importBatch.updateMany({
    where: { id, status: 'STAGED' },
    data: { status: 'PUBLISHED', publishedAt: new Date() },
  })
  if (count !== 1) throw new Error(`Import batch ${id} is not staged`)
}

/**
 * Drops a STAGED batch: its rows are deleted and the batch is kept as
 * DISCARDED. Two writes, so it runs in the caller's transaction.
 */
export async function discardBatch(id: string, tx: Prisma.TransactionClient): Promise<void> {
  const { count } = await tx.importBatch.updateMany({
    where: { id, status: 'STAGED' },
    data: { status: 'DISCARDED' },
  })
  if (count !== 1) throw new Error(`Import batch ${id} is not staged`)
  await tx.transaction.deleteMany({ where: { importBatchId: id } })
}
