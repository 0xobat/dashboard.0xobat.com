import { readTimeZone } from '@/lib/finance/user-settings'
import { prisma, serialize } from '@/lib/prisma'
import { BASE_CURRENCY, convertWithRates, rateToBase } from '@/lib/finance/currency'
import { getExchangeRates } from '@/lib/finance/fx-rates'
import { accountSyncState, balanceToday, oldestBalanceUpdate } from '@/lib/finance/account-status'
import { isOpenInMonth } from '@/lib/finance/account-types'
import { liveNetWorth, type LiveNetWorth } from '@/lib/finance/net-worth-live'
import { monthInZone } from '@/lib/finance/snapshot-months'

/**
 * The accounts list, session-free (moved from actions/finance/accounts.ts).
 * The Accounts screen, the dashboard and the finance API all call it.
 */

/** An account's own latest month-end balance, not the newest month any account has. */
const LATEST_SNAPSHOT = {
  orderBy: { month: 'desc' as const },
  take: 1,
  select: { balance: true },
}

/**
 * Get all active accounts, optionally filtered by tracksCashflow. Each carries
 * what balanceToday reads: its linked Plaid balances, its own latest month-end
 * balance and its rate to the base currency.
 */
export async function loadAccounts(userId: string, filter?: { tracksCashflow?: boolean }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = { userId, isActive: true }
  if (filter?.tracksCashflow !== undefined) {
    where.tracksCashflow = filter.tracksCashflow
  }

  const [accounts, rates] = await Promise.all([
    prisma.account.findMany({
      where,
      include: {
        plaidAccounts: {
          where: { isActive: true },
          select: { id: true, type: true, balanceCurrent: true, balanceLastUpdated: true },
          // Oldest update first: sync warnings read the first, and a sum is only
          // as fresh as its oldest part.
          orderBy: [{ balanceLastUpdated: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        },
        snapshots: LATEST_SNAPSHOT,
      },
      orderBy: { sortOrder: 'asc' },
    }),
    getExchangeRates(),
  ])
  return serialize(accounts).map(({ snapshots, ...a }) => ({
    ...a,
    // Base units per one unit of the account's currency today, so the client can
    // add balances across currencies the way getNetWorthHistory does.
    baseRate: rateToBase(rates, a.currency),
    recordedBalance: snapshots[0] ? Number(snapshots[0].balance) : null,
  }))
}

/**
 * Today's net worth on the server, from the same accounts and the same sum as
 * the Accounts screen (lib/finance/net-worth-live.ts). `allBalances` adds the
 * accounts that list leaves out: a deactivated account a savings goal still
 * links counts its latest month-end balance until it is closed.
 */
export async function loadLiveNetWorth(
  userId: string,
  now = new Date()
): Promise<LiveNetWorth & { allBalances: Map<string, number> }> {
  const [accounts, inactive, rates, timeZone] = await Promise.all([
    loadAccounts(userId),
    prisma.account.findMany({
      where: { userId, isActive: false },
      select: { id: true, currency: true, closedAt: true, snapshots: LATEST_SNAPSHOT },
    }),
    getExchangeRates(),
    readTimeZone(userId),
  ])
  const live = liveNetWorth(accounts)
  const allBalances = new Map(live.baseBalances)
  const month = monthInZone(now, timeZone)
  for (const a of inactive) {
    if (!a.snapshots[0] || !isOpenInMonth(a.closedAt, month)) continue
    allBalances.set(
      a.id,
      convertWithRates(Number(a.snapshots[0].balance), a.currency, BASE_CURRENCY, rates)
    )
  }
  return { ...live, allBalances }
}

export interface ApiAccount {
  id: string
  name: string
  type: string
  subtype: string | null
  role: string
  institution: string | null
  currency: string
  /** Last Plaid balance when linked, else the account's latest snapshot; in `currency`. */
  balance: number | null
  balanceCad: number | null
  tracksCashflow: boolean
  countsAsRunway: boolean
  /** ISO, or null when never synced or manual. */
  lastSynced: string | null
  connection: 'manual' | 'active' | 'needs_reconnect' | 'error'
  stale: boolean
  warning: string | null
}

/**
 * Accounts as the finance API's list_accounts returns them: the Accounts
 * screen's balance and sync rules (lib/finance/account-status.ts) over the
 * same loaders.
 */
export async function listApiAccounts(userId: string, now = Date.now()): Promise<ApiAccount[]> {
  const [accounts, items] = await Promise.all([
    loadAccounts(userId),
    prisma.plaidItem.findMany({
      where: { userId },
      select: {
        status: true,
        errorCode: true,
        lastSyncedAt: true,
        plaidAccounts: { select: { accountId: true } },
      },
    }),
  ])
  const itemByAccount = new Map<string, (typeof items)[number]>()
  for (const item of items) {
    for (const pa of item.plaidAccounts) if (pa.accountId) itemByAccount.set(pa.accountId, item)
  }

  return accounts.map((a) => {
    const today = balanceToday(a)
    const item = itemByAccount.get(a.id) ?? null
    const sync = accountSyncState(
      { balanceLastUpdated: oldestBalanceUpdate(a.plaidAccounts), item },
      now
    )
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      subtype: a.subtype,
      role: a.role,
      institution: a.institution,
      currency: a.currency,
      balance: today?.balance ?? null,
      balanceCad: today ? Math.round(today.baseBalance * 100) / 100 : null,
      tracksCashflow: a.tracksCashflow,
      countsAsRunway: a.countsAsRunway,
      lastSynced: sync.lastSynced ? sync.lastSynced.toISOString() : null,
      connection: !item
        ? 'manual'
        : sync.needsReconnect
          ? 'needs_reconnect'
          : item.status === 'ACTIVE'
            ? 'active'
            : 'error',
      stale: sync.stale,
      warning: sync.warning,
    }
  })
}
