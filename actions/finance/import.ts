'use server'

import { revalidatePath } from 'next/cache'
import { Prisma, type ImportBatchStatus, type ImportSource } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getCurrentUserId } from './auth'
import { recordAudit } from '@/lib/finance/audit'
import { publishImportBatch as publishBatchFor } from '@/lib/finance/mutations'
import {
  discardBatch,
  fingerprint,
  REVIEW_FLAGS,
  stageFiles,
  withImportLock,
} from '@/lib/import/pipeline'
import { setAccountAlias, type AccountAliasInput } from '@/lib/import/alias'
import { detectUpload, dropAfterCutover, dropKnownRows, toParsedSources } from '@/lib/import/upload'

/**
 * Ledger start: rows dated before it are never imported.
 * `LEDGER_START=YYYY-MM-DD` moves it for a deployment with older history.
 */
function ledgerStart(): string {
  const configured = process.env.LEDGER_START?.trim()
  return configured && /^\d{4}-\d{2}-\d{2}$/.test(configured) ? configured : '2025-01-01'
}

/** Server Actions accept bodies up to 1 MB by default. */
const MAX_UPLOAD_BYTES = 1_000_000

export interface ImportBatchView {
  id: string
  source: ImportSource
  status: ImportBatchStatus
  filename: string | null
  account: string | null
  firstDate: string | null
  lastDate: string | null
  rowCount: number
  duplicateCount: number
  reviewCount: number
  importedAt: string
  publishedAt: string | null
}

const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null)

/** Month range from the batch's stats, for a discarded batch whose rows are gone. */
function monthsFromStats(stats: unknown): { first: string | null; last: string | null } {
  const byMonth = (stats as { byMonth?: Record<string, number> } | null)?.byMonth
  const months = byMonth ? Object.keys(byMonth).sort() : []
  return { first: months[0] ?? null, last: months.at(-1) ?? null }
}

/** Every import batch, newest first, with its date range and review count. */
export async function getImportBatches(): Promise<ImportBatchView[]> {
  const userId = await getCurrentUserId()
  const batches = await prisma.importBatch.findMany({
    where: { userId },
    include: { account: { select: { name: true } } },
    orderBy: { importedAt: 'desc' },
  })
  const ids = batches.map((b) => b.id)
  const [ranges, review] = await Promise.all([
    prisma.transaction.groupBy({
      by: ['importBatchId'],
      where: { userId, importBatchId: { in: ids } },
      _min: { date: true },
      _max: { date: true },
    }),
    prisma.transaction.groupBy({
      by: ['importBatchId'],
      where: {
        userId,
        importBatchId: { in: ids },
        OR: [{ categoryId: null }, { reviewFlags: { hasSome: REVIEW_FLAGS } }],
      },
      _count: { _all: true },
    }),
  ])
  const rangeOf = new Map(ranges.map((r) => [r.importBatchId, r]))
  const reviewOf = new Map(review.map((r) => [r.importBatchId, r._count._all]))

  return batches.map((b) => {
    const range = rangeOf.get(b.id)
    const fallback = monthsFromStats(b.stats)
    return {
      id: b.id,
      source: b.source,
      status: b.status,
      filename: b.filename,
      account: b.account?.name ?? null,
      firstDate: isoDate(range?._min.date) ?? fallback.first,
      lastDate: isoDate(range?._max.date) ?? fallback.last,
      rowCount: b.rowCount,
      duplicateCount: b.duplicateCount,
      reviewCount: reviewOf.get(b.id) ?? 0,
      importedAt: b.importedAt.toISOString(),
      publishedAt: b.publishedAt?.toISOString() ?? null,
    }
  })
}

function revalidateLedger() {
  for (const path of ['/settings/import', '/', '/transactions', '/reports', '/budget', '/accounts'])
    revalidatePath(path)
}

/** Publishes a staged batch, so its rows count in every report. */
export async function publishImportBatch(id: string): Promise<{ success: true }> {
  const userId = await getCurrentUserId()
  // Shared with the finance API; the screen has no review gate (the runbook
  // asks for the import report to be read first).
  const result = await publishBatchFor(userId, id, 'web', { requireChecks: false })
  if (!result.ok) {
    throw new Error(result.code === 'NOT_FOUND' ? 'Import batch not found' : result.error)
  }
  revalidateLedger()
  return { success: true }
}

/** Discards a staged batch: its rows are deleted, the batch is kept as DISCARDED. */
export async function discardImportBatch(id: string): Promise<{ success: true }> {
  const userId = await getCurrentUserId()
  await prisma.$transaction(async (tx) => {
    const batch = await tx.importBatch.findFirst({
      where: { id, userId },
      select: { source: true, status: true, rowCount: true, importedAt: true },
    })
    if (!batch) throw new Error('Import batch not found')
    await discardBatch(id, tx)
    await recordAudit(tx, {
      userId,
      actor: 'web',
      tool: 'discard_import_batch',
      entityType: 'import_batch',
      entityId: id,
      before: batch,
      after: { status: 'DISCARDED' },
    })
  })
  revalidateLedger()
  return { success: true }
}

/**
 * Maps one source key of an upload (for a generic CSV, its file name) to one
 * of the user's accounts. Rows already staged are not moved; the file is
 * staged again to bring in the rows this key held back.
 */
export async function mapImportAccount(
  input: AccountAliasInput
): Promise<{ success: true; accountName: string } | { success: false; error: string }> {
  const userId = await getCurrentUserId()
  const result = await setAccountAlias(userId, input, 'web')
  if (!result.ok) return { success: false, error: result.error }
  revalidatePath('/settings/import')
  return { success: true, accountName: result.alias.accountName }
}

export type StageUploadResult =
  | {
      success: true
      batches: { id: string; source: ImportSource; rowCount: number; duplicateCount: number }[]
      skipped: number
      /** Rows dated after a Plaid-linked account's cutover: Plaid owns those days. */
      afterCutover: number
      /** Rows dated before the ledger start, which are never imported. */
      beforeStart: { rows: number; since: string }
      /** What the staged rows add up to, so a file with flipped signs shows before it is published. */
      totals: { moneyOut: string; moneyIn: string }
      /** Where each generic CSV's rows went: its file-name key and the account mapped to it. */
      mapped: { source: ImportSource; key: string; accountId: string; rows: number }[]
      unmapped: { source: ImportSource; key: string; rows: number }[]
      contextOnly: number
    }
  | { success: false; error: string }

/**
 * Stages uploaded CSVs through the import pipeline: detects each file's
 * format, drops rows already in the ledger, then `stageFiles` maps accounts,
 * flags duplicates, pairs transfers and categorises. Nothing counts in a
 * report until the batch is published.
 */
export async function stageUpload(formData: FormData): Promise<StageUploadResult> {
  const userId = await getCurrentUserId()
  const files = formData.getAll('files').filter((f): f is File => f instanceof File)
  if (files.length === 0) return { success: false, error: 'Choose at least one CSV file' }
  const total = files.reduce((sum, f) => sum + f.size, 0)
  if (total > MAX_UPLOAD_BYTES) {
    return { success: false, error: 'Files are too large; upload at most 1 MB at a time' }
  }

  let detected
  try {
    const mappedKeys = new Set(
      (
        await prisma.accountAlias.findMany({
          where: { userId, account: { userId } },
          select: { source: true, key: true },
        })
      ).map((a) => `${a.source}|${a.key}`)
    )
    detected = await Promise.all(
      files.map(async (f) =>
        detectUpload(
          { filename: f.name, text: await f.text() },
          { fixedKeyMapped: (source, key) => mappedKeys.has(`${source}|${key}`) }
        )
      )
    )
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : 'Could not read the files' }
  }
  const contextOnly = detected.filter((f) => f.role === 'context').length

  try {
    // Reading what the ledger holds and staging run under the user's import
    // lock, so a second upload sees the rows the first staged.
    const result = await withImportLock(prisma, userId, async (tx) => {
      const aliases = await tx.accountAlias.findMany({ where: { userId, account: { userId } } })
      const aliasMap = new Map(aliases.map((a) => [`${a.source}|${a.key}`, a.accountId]))
      const accountFor = (source: ImportSource, key: string) => aliasMap.get(`${source}|${key}`)

      // Days after a Plaid-linked account's cutover belong to live sync, not to an upload.
      const linked = await tx.account.findMany({
        where: { userId, cutoverDate: { not: null }, plaidAccounts: { some: {} } },
        select: { id: true, cutoverDate: true },
      })
      const cutoverOf = new Map(
        linked.map((a) => [a.id, a.cutoverDate!.toISOString().slice(0, 10)])
      )
      const trimmed = dropAfterCutover(toParsedSources(detected), accountFor, (id) =>
        cutoverOf.get(id)
      )

      // Existing rows on the uploaded accounts: imported ones carry a fingerprint, live ones get one here.
      const sources = trimmed.sources
      const accountIds = new Set<string>()
      let earliest: string | null = null
      for (const s of sources) {
        for (const r of s.rows) {
          const id = accountFor(s.source, r.sourceKey)
          if (id) accountIds.add(id)
          if (!earliest || r.date < earliest) earliest = r.date
        }
      }
      const existing = await tx.transaction.findMany({
        where: {
          userId,
          accountId: { in: [...accountIds] },
          ...(earliest ? { date: { gte: new Date(`${earliest}T00:00:00Z`) } } : {}),
        },
        select: { accountId: true, date: true, amount: true, description: true, fingerprint: true },
      })
      const known = new Map<string, number>()
      for (const t of existing) {
        const fp =
          t.fingerprint ??
          fingerprint(
            {
              date: t.date.toISOString().slice(0, 10),
              amount: t.amount,
              description: t.description,
            },
            t.accountId
          )
        known.set(fp, (known.get(fp) ?? 0) + 1)
      }
      const fresh = dropKnownRows(sources, accountFor, known)

      // What this upload would stage, summed, and where each generic file goes.
      const since = ledgerStart()
      let beforeStart = 0
      let moneyOut = new Prisma.Decimal(0)
      let moneyIn = new Prisma.Decimal(0)
      const mapped = new Map<
        string,
        { source: ImportSource; key: string; accountId: string; rows: number }
      >()
      for (const s of fresh.sources) {
        if (s.role === 'context') continue
        for (const r of s.rows) {
          const accountId = accountFor(s.source, r.sourceKey)
          if (!accountId) continue
          if (r.date < since) {
            beforeStart++
            continue
          }
          if (r.amount.isNegative()) moneyOut = moneyOut.minus(r.amount)
          else moneyIn = moneyIn.plus(r.amount)
          if (s.source === 'generic_csv') {
            const id = `${s.source}|${r.sourceKey}`
            const entry = mapped.get(id) ?? {
              source: s.source,
              key: r.sourceKey,
              accountId,
              rows: 0,
            }
            entry.rows++
            mapped.set(id, entry)
          }
        }
      }

      const { batches, report } = await stageFiles({
        db: tx,
        userId,
        sources: fresh.sources,
        since,
      })
      if (batches.length > 0) {
        await recordAudit(tx, {
          userId,
          actor: 'web',
          tool: 'stage_import',
          entityType: 'import_batch',
          after: { batches },
        })
      }
      return {
        batches,
        report,
        skipped: fresh.skipped,
        afterCutover: trimmed.afterCutover,
        beforeStart: { rows: beforeStart, since },
        totals: { moneyOut: moneyOut.toFixed(2), moneyIn: moneyIn.toFixed(2) },
        mapped: [...mapped.values()],
      }
    })
    revalidatePath('/settings/import')
    return {
      success: true,
      batches: result.batches,
      skipped: result.skipped,
      afterCutover: result.afterCutover,
      beforeStart: result.beforeStart,
      totals: result.totals,
      mapped: result.mapped,
      unmapped: result.report.unmapped,
      contextOnly,
    }
  } catch (e) {
    console.error('Failed to stage upload:', e)
    return { success: false, error: 'Staging failed; nothing was imported' }
  }
}
