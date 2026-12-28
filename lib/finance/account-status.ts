import type { AccountType } from '@prisma/client'
import { toBase } from './account-totals'
import { reconnectSoon } from '../plaid/item-status'
import { plaidBalanceForAccount } from './account-types'

/**
 * Account balance and sync health, shared by the Accounts screen, the
 * dashboard notices and the finance API (list_accounts, get_sync_status).
 * Pure, pinned by tests/unit/finance-api-read.spec.ts.
 */

/** A linked account is stale once its balance is more than this many days old. */
export const STALE_DAYS = 3
const DAY_MS = 24 * 60 * 60 * 1000

/** Plaid item statuses that need the user to reconnect. */
const RECONNECT_STATUSES = new Set(['ERROR', 'REAUTH_REQUIRED'])

type DateLike = Date | string | null | undefined

function validDate(raw: DateLike): Date | null {
  if (!raw) return null
  const d = raw instanceof Date ? raw : new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

export interface SyncInput {
  /** The linked Plaid account's balanceLastUpdated (oldestBalanceUpdate for an account's links). */
  balanceLastUpdated: DateLike
  /** The account's Plaid item, or null for a manual account. */
  item: { status: string; errorCode?: string | null; lastSyncedAt: DateLike } | null
}

export interface AccountSync {
  linked: boolean
  lastSynced: Date | null
  /** Whole days since lastSynced, or null when never synced. */
  days: number | null
  /** Warning text when the item is in error or stale; null when healthy or manual. */
  warning: string | null
  stale: boolean
  needsReconnect: boolean
}

export function accountSyncState(
  { balanceLastUpdated, item }: SyncInput,
  now: number
): AccountSync {
  const lastSynced = validDate(balanceLastUpdated ?? item?.lastSyncedAt ?? null)
  if (!item) {
    return {
      linked: false,
      lastSynced,
      days: null,
      warning: null,
      stale: false,
      needsReconnect: false,
    }
  }

  const days = lastSynced ? Math.floor((now - lastSynced.getTime()) / DAY_MS) : null
  let warning: string | null = null
  if (days == null) warning = 'Not synced yet'
  else if (days > STALE_DAYS || (item.status !== 'ACTIVE' && days >= 1))
    warning = `Not synced for ${days} day${days === 1 ? '' : 's'}`
  else if (item.status !== 'ACTIVE') warning = 'Connection needs attention'
  else if (reconnectSoon(item.status, item.errorCode)) warning = 'Reconnect soon'
  return {
    linked: true,
    lastSynced,
    days,
    warning,
    stale: days == null || days > STALE_DAYS,
    needsReconnect:
      RECONNECT_STATUSES.has(item.status) || reconnectSoon(item.status, item.errorCode),
  }
}

/** Live Plaid balance when linked, else the latest recorded snapshot. In the account's currency. */
export function accountBalance(
  account: {
    type: AccountType
    plaidAccounts?: { balanceCurrent: unknown; type: string | null }[] | null
  },
  snapshotBalance: unknown
): number | null {
  const linked = (account.plaidAccounts ?? [])
    .filter((pa) => pa.balanceCurrent != null)
    .map((pa) => plaidBalanceForAccount(account.type, pa.type, Number(pa.balanceCurrent)))
    .filter(Number.isFinite)
  if (linked.length > 0) return linked.reduce((s, b) => s + b, 0)
  if (snapshotBalance != null) {
    const n = Number(snapshotBalance)
    return Number.isFinite(n) ? n : null
  }
  return null
}

/** What an account's balance today is read from (loadAccounts). */
export interface BalanceSources {
  type: AccountType
  /** Base units per one unit of the account's currency. */
  baseRate: number | null | undefined
  plaidAccounts?: { balanceCurrent: unknown; type: string | null }[] | null
  /** The account's own latest month-end balance, whichever month that is. */
  recordedBalance?: unknown
}

export interface TodayBalance {
  /** In the account's currency. */
  balance: number
  /** In the base currency. */
  baseBalance: number
  source: 'live' | 'snapshot'
}

/**
 * An account's balance today: the one calculation behind Accounts, net worth,
 * goals and Runway. The last balance Plaid sent, whatever state the connection
 * is in and summed over every linked Plaid account, else the account's own
 * latest month-end balance. Null when it has neither.
 */
export function balanceToday(account: BalanceSources): TodayBalance | null {
  const live = accountBalance(account, null)
  const balance = live ?? accountBalance(account, account.recordedBalance)
  if (balance === null) return null
  return {
    balance,
    baseBalance: toBase(balance, account.baseRate),
    source: live === null ? 'snapshot' : 'live',
  }
}

/**
 * How old an account's balance is: the oldest update among its links that have
 * a balance, since the balance is their sum. Null when none has a time.
 */
export function oldestBalanceUpdate(
  links: readonly { balanceLastUpdated: DateLike; balanceCurrent?: unknown }[] | null | undefined
): Date | null {
  const all = links ?? []
  const counted = all.filter((l) => l.balanceCurrent != null)
  const times = (counted.length > 0 ? counted : all).flatMap(
    (l) => validDate(l.balanceLastUpdated)?.getTime() ?? []
  )
  return times.length > 0 ? new Date(Math.min(...times)) : null
}

export interface StaleAccount {
  name: string
  days: number
}

/**
 * Linked accounts whose balance is more than STALE_DAYS old, worst first (the
 * dashboard's stale-feed notice).
 */
export function staleAccounts(
  accounts: readonly {
    name: string
    plaidAccounts?: { balanceLastUpdated: DateLike; balanceCurrent?: unknown }[] | null
  }[],
  now: number
): StaleAccount[] {
  const stale: StaleAccount[] = []
  for (const a of accounts) {
    const updated = oldestBalanceUpdate(a.plaidAccounts)
    if (!updated) continue
    const days = Math.floor((now - updated.getTime()) / DAY_MS)
    if (days > STALE_DAYS) stale.push({ name: a.name, days })
  }
  return stale.sort((x, y) => y.days - x.days)
}
