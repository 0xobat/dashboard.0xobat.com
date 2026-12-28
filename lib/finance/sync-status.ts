import { prisma } from '@/lib/prisma'
import { isMissingRelation } from '@/lib/db-guards'
import { accountSyncState } from '@/lib/finance/account-status'
import type { FxStatus } from '@/lib/finance/currency'
import { loadFx } from '@/lib/finance/fx-rates'

/**
 * Sync health per Plaid item and account (the finance API's get_sync_status),
 * with the Accounts screen's stale and reconnect rules.
 */

export interface SyncStatus {
  items: {
    id: string
    institutionName: string | null
    status: string
    errorCode: string | null
    lastSyncedAt: string | null
    needsReconnect: boolean
    accounts: {
      accountId: string
      name: string
      lastSynced: string | null
      stale: boolean
      warning: string | null
    }[]
  }[]
  /** The last finished autonomous sync run, or null when none has run. */
  lastRun: { finishedAt: string | null; status: string } | null
  staleCount: number
  needsReconnectCount: number
  /** Each foreign currency's latest rate day; stale when it could not be confirmed lately. */
  exchangeRates: FxStatus[]
}

export async function loadSyncStatus(userId: string, now = Date.now()): Promise<SyncStatus> {
  const [items, lastRun, fx] = await Promise.all([
    prisma.plaidItem.findMany({
      where: { userId },
      select: {
        id: true,
        institutionName: true,
        status: true,
        errorCode: true,
        lastSyncedAt: true,
        plaidAccounts: {
          where: { isActive: true, accountId: { not: null } },
          select: {
            accountId: true,
            balanceLastUpdated: true,
            account: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.syncRun
      .findFirst({
        where: { finishedAt: { not: null } },
        orderBy: { finishedAt: 'desc' },
        select: { finishedAt: true, status: true },
      })
      .catch((error: unknown) => {
        if (isMissingRelation(error)) return null
        throw error
      }),
    loadFx(),
  ])

  let staleCount = 0
  const out = items.map((item) => {
    const accounts = item.plaidAccounts.map((pa) => {
      const sync = accountSyncState({ balanceLastUpdated: pa.balanceLastUpdated, item }, now)
      if (sync.stale) staleCount++
      return {
        accountId: pa.accountId!,
        name: pa.account?.name ?? 'Unnamed account',
        lastSynced: sync.lastSynced ? sync.lastSynced.toISOString() : null,
        stale: sync.stale,
        warning: sync.warning,
      }
    })
    return {
      id: item.id,
      institutionName: item.institutionName,
      status: item.status,
      errorCode: item.errorCode,
      lastSyncedAt: item.lastSyncedAt ? item.lastSyncedAt.toISOString() : null,
      needsReconnect: accountSyncState({ balanceLastUpdated: null, item }, now).needsReconnect,
      accounts,
    }
  })

  return {
    items: out,
    lastRun: lastRun
      ? { finishedAt: lastRun.finishedAt?.toISOString() ?? null, status: lastRun.status }
      : null,
    staleCount,
    needsReconnectCount: out.filter((i) => i.needsReconnect).length,
    exchangeRates: fx.status,
  }
}
