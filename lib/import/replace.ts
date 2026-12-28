import type { Prisma, PrismaClient } from '@prisma/client'
import { CUTOVER_ECHO_DAYS, ECHO_MATCH_DAYS, matchCutoverEchoes } from '../plaid/cutover'
import { coverageGaps, uncoveredAccounts, type AccountDay } from './checks'
import { publishBatch } from './pipeline'

/**
 * Settling an import whose batches are staged: the checks run first, with the
 * old ledger whole, and only a run that publishes deletes anything.
 */

export interface ReplaceLedgerInput {
  userId: string
  /** The batches just staged; every other import batch is replaced. */
  newBatchIds: string[]
  /** Account id to YYYY-MM-DD: Plaid owns every day after it. */
  cutover: ReadonlyMap<string, string>
  /** `--until`: the last day the export owns, when it is not each file's own. */
  until?: string
}

/** What replacing the ledger would do. Read only. */
export interface ReplacePlan {
  /** Accounts with rows to delete and no staged rows: the replacement is refused. */
  uncovered: string[]
  /** Months the staged rows cover less fully than the rows they replace. */
  gaps: { accountId: string; months: string[] }[]
  /**
   * Rows to delete that were, or may have been, edited by hand: a category,
   * note, name or exclusion set by hand, a category with no record of what set
   * it (ruleMayReplace keeps those too), or a category the audit log shows
   * cleared by hand.
   */
  handEdited: number
  deleted: number
  keptPlaid: number
  /** Kept live rows that repeat a staged row just after its account's cutover. */
  echoIds: string[]
}

/**
 * Live Plaid rows the replacement keeps: on accounts with no cutover (no
 * export covers them) or dated after it; the sync cursor would not deliver
 * them again.
 */
export function keepPlaidWhere(cutover: ReadonlyMap<string, string>): Prisma.TransactionWhereInput {
  return {
    importBatchId: null,
    source: 'PLAID',
    OR: [
      { accountId: { notIn: [...cutover.keys()] } },
      ...[...cutover].map(([accountId, date]) => ({
        accountId,
        date: { gt: new Date(`${date}T00:00:00Z`) },
      })),
    ],
  }
}

/** Every row the replacement deletes: all but the staged batches and the kept live rows. */
function replacedWhere(input: ReplaceLedgerInput): Prisma.TransactionWhereInput {
  return {
    userId: input.userId,
    // Spelled out so rows with no batch are not lost to SQL NULL logic.
    OR: [{ importBatchId: null }, { importBatchId: { notIn: input.newBatchIds } }],
    NOT: keepPlaidWhere(input.cutover),
  }
}

/**
 * The accounts and days of the rows to delete, and of the staged rows. The
 * first are every row the replacement deletes, live Plaid rows included: sync
 * does not deliver a day up to the cutover again.
 */
async function ledgerDays(db: Prisma.TransactionClient, input: ReplaceLedgerInput) {
  const days = async (where: Prisma.TransactionWhereInput): Promise<AccountDay[]> =>
    (await db.transaction.groupBy({ by: ['accountId', 'date'], where })).map((r) => ({
      accountId: r.accountId,
      date: r.date.toISOString().slice(0, 10),
    }))
  const [previous, staged] = await Promise.all([
    days(replacedWhere(input)),
    days({ userId: input.userId, importBatchId: { in: input.newBatchIds } }),
  ])
  const uncovered = uncoveredAccounts(
    previous.map((r) => r.accountId),
    staged.map((r) => r.accountId)
  )
  return { previous, staged, uncovered }
}

/**
 * Live Plaid rows that echo a staged row just after the account's cutover,
 * paired one for one (matchCutoverEchoes, as live sync does before inserting).
 */
async function cutoverEchoIds(
  db: Prisma.TransactionClient,
  { userId, newBatchIds, cutover }: ReplaceLedgerInput
): Promise<string[]> {
  const select = {
    id: true,
    date: true,
    amount: true,
    description: true,
    originalDescription: true,
  } as const
  const toRow = (r: Prisma.TransactionGetPayload<{ select: typeof select }>) => ({
    id: r.id,
    date: r.date.toISOString().slice(0, 10),
    amount: r.amount.toFixed(2),
    descriptions: [r.description, r.originalDescription ?? ''],
  })
  const out: string[] = []
  for (const [accountId, date] of cutover) {
    const cutoverDate = new Date(`${date}T00:00:00Z`)
    const daysFrom = (n: number) => new Date(cutoverDate.getTime() + n * 86_400_000)
    const live = await db.transaction.findMany({
      where: {
        userId,
        accountId,
        importBatchId: null,
        source: 'PLAID',
        date: { gt: cutoverDate, lte: daysFrom(CUTOVER_ECHO_DAYS) },
      },
      select,
    })
    if (live.length === 0) continue
    const imported = await db.transaction.findMany({
      where: {
        userId,
        accountId,
        importBatchId: { in: newBatchIds },
        date: { gte: daysFrom(-ECHO_MATCH_DAYS), lte: cutoverDate },
      },
      select,
    })
    out.push(...matchCutoverEchoes(live.map(toRow), cutoverDate, imported.map(toRow)))
  }
  return out
}

/**
 * Rows whose category was cleared by hand, or that were marked a transfer with
 * no category to file them under. Neither leaves a mark on the row
 * (handSetCategory), only in the audit log.
 */
async function handClearedIds(db: Prisma.TransactionClient, userId: string): Promise<string[]> {
  type Filed = { categoryId?: string | null; isTransfer?: boolean } | null
  const edits = await db.auditLog.findMany({
    where: { userId, entityType: 'transaction', entityId: { not: null } },
    select: { entityId: true, before: true, after: true },
  })
  const ids = edits.flatMap((e) => {
    const before = e.before as Filed
    const after = e.after as Filed
    if (!before || !after || after.categoryId !== null) return []
    const cleared = before.categoryId !== null
    const toggled = after.isTransfer !== undefined && after.isTransfer !== before.isTransfer
    return cleared || toggled ? [e.entityId!] : []
  })
  return [...new Set(ids)]
}

/** What replacing the old ledger with the staged batches would do. */
export async function planReplace(
  db: Prisma.TransactionClient,
  input: ReplaceLedgerInput
): Promise<ReplacePlan> {
  const { previous, staged, uncovered } = await ledgerDays(db, input)
  const replaced = replacedWhere(input)
  const clearedIds = await handClearedIds(db, input.userId)
  const [deleted, handEdited, keptPlaid, echoIds] = await Promise.all([
    db.transaction.count({ where: replaced }),
    db.transaction.count({
      where: {
        AND: [
          replaced,
          {
            OR: [
              { categorySource: 'USER' },
              { notes: { not: null } },
              { descriptionEdited: true },
              { isExcluded: true },
              { categoryId: { not: null }, categorySource: null },
              // Only while it is still cleared: a rule may have filed it since.
              { id: { in: clearedIds }, categoryId: null, categorySource: null },
            ],
          },
        ],
      },
    }),
    db.transaction.count({ where: { userId: input.userId, ...keepPlaidWhere(input.cutover) } }),
    cutoverEchoIds(db, input),
  ])
  return {
    uncovered,
    gaps: coverageGaps(previous, staged, input.until),
    handEdited,
    deleted,
    keptPlaid,
    echoIds,
  }
}

const LONG_TRANSACTION = { timeout: 600_000, maxWait: 60_000 }

/** Removes the staged batches and their rows. The old ledger is not touched. */
async function discardStaged(db: PrismaClient, newBatchIds: string[]): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.transaction.deleteMany({ where: { importBatchId: { in: newBatchIds } } })
    await tx.importBatch.deleteMany({ where: { id: { in: newBatchIds } } })
  }, LONG_TRANSACTION)
}

/**
 * Replaces the old ledger with the staged batches and publishes them, in one
 * transaction: there is no moment when the old rows are gone and the new ones
 * do not count. The cutovers are saved in it too, so an import that does not
 * land leaves every account's cutover as it was and the next Plaid sync does
 * not skip days whose imported rows were never kept.
 *
 * Returns the accounts left uncovered, having written nothing, when one with
 * rows to delete gets no staged rows (a missing or partial export): the
 * replacement would erase that history with nothing in its place.
 */
async function replaceLedger(db: PrismaClient, input: ReplaceLedgerInput): Promise<string[]> {
  const { userId, newBatchIds, cutover } = input
  return db.$transaction(async (tx) => {
    const { uncovered } = await ledgerDays(tx, input)
    if (uncovered.length > 0) return uncovered

    for (const [id, date] of cutover) {
      await tx.account.update({
        where: { id },
        data: { cutoverDate: new Date(`${date}T00:00:00Z`) },
      })
    }
    await tx.transaction.deleteMany({ where: replacedWhere(input) })
    const echoIds = await cutoverEchoIds(tx, input)
    if (echoIds.length > 0) {
      await tx.transaction.deleteMany({
        where: { userId, id: { in: echoIds }, importBatchId: null },
      })
    }
    await tx.importBatch.deleteMany({ where: { userId, id: { notIn: newBatchIds } } })
    for (const id of newBatchIds) await publishBatch(id, tx)
    return []
  }, LONG_TRANSACTION)
}

export interface SettleImportInput extends ReplaceLedgerInput {
  /** Without it the run is a preview: the checks run and the staged rows are removed. */
  publish: boolean
  publishDespiteFailures: boolean
  /** Runs the checks and writes the report; returns the names of those that failed. */
  check: (plan: ReplacePlan) => Promise<string[]>
}

export type SettleImportResult =
  | { status: 'published' | 'preview' | 'checks-failed'; failed: string[] }
  | { status: 'refused'; uncovered: string[] }

/**
 * Checks the staged batches, then either replaces the old ledger with them or
 * removes them. Every outcome but 'published' leaves the ledger, its hand
 * edits and every cutover as they were, and leaves nothing staged: publishing
 * a staged batch later would count its rows beside the old ones.
 */
export async function settleImport(
  db: PrismaClient,
  input: SettleImportInput
): Promise<SettleImportResult> {
  try {
    const plan = await planReplace(db, input)
    if (plan.uncovered.length > 0) {
      await discardStaged(db, input.newBatchIds)
      return { status: 'refused', uncovered: plan.uncovered }
    }
    const failed = await input.check(plan)
    const accepted = failed.length === 0 || input.publishDespiteFailures
    if (!input.publish || !accepted) {
      await discardStaged(db, input.newBatchIds)
      return { status: input.publish ? 'checks-failed' : 'preview', failed }
    }
    const uncovered = await replaceLedger(db, input)
    if (uncovered.length > 0) {
      await discardStaged(db, input.newBatchIds)
      return { status: 'refused', uncovered }
    }
    return { status: 'published', failed }
  } catch (error) {
    // The first error is the one to show, whether or not the clean-up works.
    await discardStaged(db, input.newBatchIds).catch(() =>
      console.error('The staged batches could not be removed: discard them in Settings › Import.')
    )
    throw error
  }
}
