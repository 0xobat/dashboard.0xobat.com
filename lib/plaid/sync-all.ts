import { prisma } from '@/lib/prisma'
import { syncItem } from '@/lib/plaid/sync'
import { extractPlaidErrorCode } from '@/lib/plaid/error-messages'
import { plaidErrorForLog } from '@/lib/plaid/safe-error'

/** Item statuses that mean the connection needs user attention. */
const REAUTH_STATUSES = ['ERROR', 'REAUTH_REQUIRED']

/** Type alias (not interface) so it satisfies Prisma's InputJsonValue for SyncRun.detail. */
type FailedItem = {
  id: string
  institutionName: string | null
  phase: 'transactions' | 'balances'
  error: string
}

/**
 * Items the run did not try because they are not ACTIVE. Recorded so a run
 * over broken connections does not read as a clean "0 items synced": from
 * October 2026 every run synced nothing because all Items were
 * REAUTH_REQUIRED, and the row showed no failure at all.
 */
type SkippedItem = {
  id: string
  institutionName: string | null
  status: string
  errorCode: string | null
}

export interface SyncRunResult {
  syncRunId: string
  status: 'COMPLETED' | 'FAILED'
  itemsSynced: number
  itemsFailed: number
  txnsAdded: number
  txnsModified: number
  txnsRemoved: number
  balancesUpdated: number
  reauthNeeded: number
  /** Each `error` is a Plaid error code or `SYNC_FAILED`; the cause is in the sync_runs row. */
  failedItems: FailedItem[]
  skippedItems: SkippedItem[]
  /** A Plaid error code or `SYNC_FAILED`, never the thrown text. */
  error?: string
}

/**
 * Run a full autonomous sync across ALL users' active Plaid items.
 *
 * Session-free by design — callable from cron/webhook contexts where no
 * Supabase session exists (do NOT add getCurrentUserId here). Creates a
 * SyncRun row up front, syncs transactions then refreshes balances per item,
 * and records tallies + per-item failures on the row.
 *
 * Per-item failures are caught and recorded — they never throw. Only a
 * whole-run failure (e.g. Plaid item query dies) marks the run FAILED, and
 * even then the summary is returned rather than thrown.
 *
 * The sync_runs row keeps each failure's own text. The returned summary goes
 * out over HTTP (/api/cron/sync), so there every error is cut down to a Plaid
 * error code or a fixed word: a driver or Prisma message names tables,
 * columns and sometimes values.
 */
export async function runAutonomousSync(trigger = 'cron'): Promise<SyncRunResult> {
  const run = await prisma.syncRun.create({ data: { trigger } })

  let itemsSynced = 0
  let txnsAdded = 0
  let txnsModified = 0
  let txnsRemoved = 0
  let balancesUpdated = 0
  let reauthNeeded = 0
  const failedItems: FailedItem[] = []
  let skippedItems: SkippedItem[] = []
  // Distinct items with a failure in EITHER phase. Counting only the
  // transactions phase reported items_failed: 0 on runs where a balance
  // refresh had died — the run looked clean while an Item was being disabled.
  const itemsFailed = () => new Set(failedItems.map((f) => f.id)).size
  const failedForCaller = () => failedItems.map((f) => ({ ...f, error: safeError(f.error) }))

  try {
    const items = await prisma.plaidItem.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, userId: true, institutionName: true },
    })
    skippedItems = await prisma.plaidItem.findMany({
      where: { status: { not: 'ACTIVE' } },
      select: { id: true, institutionName: true, status: true, errorCode: true },
    })

    // One sync per bank: transactions, then balances (lib/plaid/sync.ts).
    for (const item of items) {
      try {
        const result = await syncItem(item.id)
        if (result.transactionsError) {
          failedItems.push({
            id: item.id,
            institutionName: item.institutionName,
            phase: 'transactions',
            error: result.transactionsError,
          })
        } else {
          itemsSynced++
        }
        txnsAdded += result.added
        txnsModified += result.modified
        txnsRemoved += result.removed
        balancesUpdated += result.balancesUpdated
        if (result.balanceError) {
          failedItems.push({
            id: item.id,
            institutionName: item.institutionName,
            phase: 'balances',
            error: result.balanceError,
          })
        }
      } catch (error) {
        console.error(`Autonomous sync failed for PlaidItem ${item.id}:`, plaidErrorForLog(error))
        failedItems.push({
          id: item.id,
          institutionName: item.institutionName,
          phase: 'transactions',
          error: errorMessage(error),
        })
      }
    }

    // Items that started ACTIVE but now need user attention (re-auth)
    reauthNeeded =
      items.length > 0
        ? await prisma.plaidItem.count({
            where: { id: { in: items.map((i) => i.id) }, status: { in: REAUTH_STATUSES } },
          })
        : 0

    await prisma.syncRun.update({
      where: { id: run.id },
      data: {
        status: 'COMPLETED',
        finishedAt: new Date(),
        itemsSynced,
        itemsFailed: itemsFailed(),
        txnsAdded,
        txnsModified,
        txnsRemoved,
        balancesUpdated,
        reauthNeeded,
        detail: { failedItems, skippedItems },
      },
    })

    return {
      syncRunId: run.id,
      status: 'COMPLETED',
      itemsSynced,
      itemsFailed: itemsFailed(),
      txnsAdded,
      txnsModified,
      txnsRemoved,
      balancesUpdated,
      reauthNeeded,
      failedItems: failedForCaller(),
      skippedItems,
    }
  } catch (error) {
    const message = errorMessage(error)
    console.error('Autonomous sync run failed:', plaidErrorForLog(error))

    // Best effort — never mask the run failure with a logging failure
    await prisma.syncRun
      .update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          finishedAt: new Date(),
          itemsSynced,
          itemsFailed: itemsFailed(),
          txnsAdded,
          txnsModified,
          txnsRemoved,
          balancesUpdated,
          reauthNeeded,
          error: message,
          detail: { failedItems, skippedItems },
        },
      })
      .catch(() => {})

    return {
      syncRunId: run.id,
      status: 'FAILED',
      itemsSynced,
      itemsFailed: itemsFailed(),
      txnsAdded,
      txnsModified,
      txnsRemoved,
      balancesUpdated,
      reauthNeeded,
      failedItems: failedForCaller(),
      skippedItems,
      error: safeError(message),
    }
  }
}

/**
 * Prefer Plaid's own error_code over the transport message. Axios reports
 * `Request failed with status code 400` for every Plaid error, which is what
 * sync_runs.detail used to record — true, and useless for telling an expired
 * login apart from a bank outage.
 */
function errorMessage(error: unknown): string {
  const code = extractPlaidErrorCode(error)
  if (code) return code
  return error instanceof Error ? error.message : String(error)
}

/** What a caller outside the server may see in place of a failure's own text. */
const FIXED_ERROR = 'SYNC_FAILED'

/** Plaid's error codes are upper-case words joined by underscores; anything else is free text. */
function safeError(text: string): string {
  return /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(text) ? text : FIXED_ERROR
}
