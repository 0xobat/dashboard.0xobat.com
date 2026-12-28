'use client'

import { HideBalancesButton, PrivateBalance } from '@/components/ui/private-balance'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, Landmark, Wallet } from 'lucide-react'
import type { AccountType } from '@prisma/client'
import { useAccounts, useNWHistory } from '@/hooks/use-accounts'
import { usePlaidConnected, usePlaidItems } from '@/hooks/use-plaid'
import { useCollapsed } from '@/hooks/use-collapsed'
import { useCurrentMonth, getPreviousMonth } from '@/hooks/use-finance-reports'
import { isLiability } from '@/lib/finance/account-types'
import { accountSyncState, balanceToday, oldestBalanceUpdate } from '@/lib/finance/account-status'
import { sumSnapshotsInBase, type BaseSnapshot } from '@/lib/finance/account-totals'
import {
  comparableMonthEnds,
  lastMonthEndBefore,
  liveNetWorth,
  withTodayPoint,
} from '@/lib/finance/net-worth-live'
import { loadFailed, retryFailed } from '@/lib/query-state'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { Segmented } from '@/components/ui/segmented'
import { AccountBadge } from '@/components/ui/account-badge'
import { Amount, formatAmount, formatSignedAmount } from '@/components/ui/amount'
import { NetWorthChart } from './net-worth-chart'
import { BalanceEditor } from './balance-editor'
import { ExchangeRateNotice } from './exchange-rate-notice'
import { PlaidLinkButton } from './plaid-link-button'
import { ReconnectButton } from './reconnect-button'

type Filter = 'net' | 'cash' | 'investments' | 'credit'
type Range = '1M' | '3M' | '6M' | 'YTD' | '1Y' | 'ALL'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'net', label: 'Net worth' },
  { value: 'cash', label: 'Cash' },
  { value: 'investments', label: 'Investments' },
  { value: 'credit', label: 'Credit cards' },
]

const FILTER_TYPES: Record<Exclude<Filter, 'net'>, AccountType[]> = {
  cash: ['CASH'],
  investments: ['INVESTMENT'],
  credit: ['CREDIT_CARD'],
}

const RANGES: { value: Range; label: string; months: number | null; phrase: string }[] = [
  { value: '1M', label: '1M', months: 1, phrase: 'this month' },
  { value: '3M', label: '3M', months: 3, phrase: 'past 3 months' },
  { value: '6M', label: '6M', months: 6, phrase: 'past 6 months' },
  { value: 'YTD', label: 'YTD', months: null, phrase: 'this year' },
  { value: '1Y', label: '1Y', months: 12, phrase: 'past year' },
  { value: 'ALL', label: 'ALL', months: null, phrase: 'all time' },
]

const GROUPS: { type: AccountType; title: string }[] = [
  { type: 'CASH', title: 'Cash' },
  { type: 'INVESTMENT', title: 'Investments' },
  { type: 'OTHER', title: 'Other assets' },
  { type: 'CREDIT_CARD', title: 'Credit cards' },
  { type: 'DEBT', title: 'Loans' },
]

type Accounts = NonNullable<ReturnType<typeof useAccounts>['data']>
type Account = Accounts[number]
type PlaidItems = NonNullable<ReturnType<typeof usePlaidItems>['data']>
type PlaidItem = PlaidItems[number]

interface Point {
  month: string
  total: number
}

function monthsBack(month: string, n: number) {
  let m = month
  for (let i = 0; i < n; i++) m = getPreviousMonth(m)
  return m
}

function rangeCutoff(range: Range, current: string): string | null {
  const def = RANGES.find((r) => r.value === range)!
  if (def.months != null) return monthsBack(current, def.months)
  if (range === 'YTD') return `${Number(current.slice(0, 4)) - 1}-12`
  return null
}

/** Sum of snapshot balances of the given types for one month-end, in CAD. */
function sumTypes(entry: { snapshots: BaseSnapshot[] }, types: AccountType[]) {
  return sumSnapshotsInBase(entry.snapshots, types)
}

function timeAgo(date: Date, now: number) {
  const mins = Math.floor((now - date.getTime()) / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.floor(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

interface SyncState {
  item: PlaidItem | null
  lastSynced: Date | null
  /** Warning text when the item is in error or stale; null when healthy or manual. */
  warning: string | null
}

function syncState(account: Account, item: PlaidItem | null, now: number): SyncState {
  const { lastSynced, warning } = accountSyncState(
    { balanceLastUpdated: oldestBalanceUpdate(account.plaidAccounts), item },
    now
  )
  return { item, lastSynced, warning }
}

function Change({
  amount,
  pct,
  liability,
  label,
  small,
}: {
  amount: number
  pct: number | null
  liability: boolean
  label: string
  small?: boolean
}) {
  const up = amount > 0
  const flat = amount === 0
  const good = flat ? null : liability ? !up : up
  return (
    <span className={small ? 'text-[13px]' : 'text-[15px]'}>
      <span
        className={cn(
          'tabular-nums',
          good === true && 'text-positive',
          good === false && 'text-negative',
          good === null && 'text-muted'
        )}
      >
        <span aria-hidden="true">{flat ? '' : up ? '↑ ' : '↓ '}</span>
        <span className="sr-only">{flat ? 'No change' : up ? 'Up' : 'Down'} </span>
        {flat ? 'No change' : <PrivateBalance>{formatAmount(amount)}</PrivateBalance>}
        {pct != null && !flat ? ` (${Math.abs(pct).toFixed(1)}%)` : ''}
      </span>{' '}
      <span className="text-muted">{label}</span>
    </span>
  )
}

export function NetWorthTracker() {
  const [filter, setFilter] = useState<Filter>('net')
  const [range, setRange] = useState<Range>('3M')
  const [now] = useState(() => Date.now())

  const accountsQuery = useAccounts()
  const historyQuery = useNWHistory()
  const { data: plaidItems } = usePlaidItems()
  const handlePlaidConnected = usePlaidConnected()
  const groupsOpen = useCollapsed('accounts')

  const accounts = accountsQuery.data
  const history = historyQuery.data

  const itemByAccount = useMemo(() => {
    const map = new Map<string, PlaidItem>()
    for (const item of plaidItems ?? []) {
      for (const pa of item.plaidAccounts ?? []) {
        if (pa.accountId) map.set(pa.accountId, item)
      }
    }
    return map
  }, [plaidItems])

  const liabilityFilter = filter === 'credit'
  const currentMonth = useCurrentMonth()

  // Finished months, the last one filled in for accounts not entered yet.
  const comparable = useMemo(
    () => comparableMonthEnds(history ?? [], currentMonth),
    [history, currentMonth]
  )

  // Month-end totals for the selected filter, newest first.
  const monthEnds: Point[] = useMemo(() => {
    if (filter === 'net') return comparable.map((h) => ({ month: h.month, total: h.total }))
    const types = FILTER_TYPES[filter]
    return comparable
      .filter((h) => h.snapshots.some((s) => types.includes(s.account.type)))
      .map((h) => ({ month: h.month, total: sumTypes(h, types) }))
  }, [comparable, filter])

  // Today's totals from account balances: the headline and the group totals
  // come from this one calculation (lib/finance/net-worth-live.ts).
  const live = useMemo(() => liveNetWorth(accounts ?? []), [accounts])
  const rows = useMemo(
    () =>
      (accounts ?? []).map((account) => ({
        account,
        balance: balanceToday(account)?.balance ?? null,
        sync: syncState(account, itemByAccount.get(account.id) ?? null, now),
      })),
    [accounts, itemByAccount, now]
  )

  const groups = GROUPS.map((g) => {
    const groupRows = rows.filter((r) => r.account.type === g.type)
    // Rows show each account in its own currency; the group total is in CAD.
    return { ...g, rows: groupRows, total: live.byType[g.type], liability: isLiability(g.type) }
  }).filter((g) => g.rows.length > 0)

  const totalAssets = live.assets
  const totalLiabilities = live.liabilities

  const visibleGroups =
    filter === 'net' ? groups : groups.filter((g) => FILTER_TYPES[filter].includes(g.type))

  // Headline: today's total for the filter. The chart keeps the month-ends and
  // ends on today; every change compares today with an earlier month-end.
  const todayValue =
    filter === 'net'
      ? live.total
      : visibleGroups.some((g) => g.rows.some((r) => r.balance != null))
        ? visibleGroups.reduce((s, g) => s + g.total, 0)
        : null
  const series = withTodayPoint(monthEnds, { month: currentMonth, total: todayValue })
  const headline = series[0]?.total ?? 0
  // Accounts exist but none has a balance today or at any month-end: there is
  // no net worth to show yet, and $0.00 would read as one.
  const noBalances = live.total === null && comparable.length === 0

  const cutoff = rangeCutoff(range, currentMonth)
  const ranged = cutoff ? series.filter((p) => p.month >= cutoff) : series
  const rangeDef = RANGES.find((r) => r.value === range)!

  const first = ranged[ranged.length - 1]
  const last = ranged[0]
  const change = first && last && ranged.length > 1 ? last.total - first.total : null
  const changePct =
    change != null && first && first.total !== 0 ? (change / Math.abs(first.total)) * 100 : null

  // Group changes: today against the last finished month-end.
  const prevEntry = lastMonthEndBefore(comparable, currentMonth)

  if (accountsQuery.isLoading || historyQuery.isLoading) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading accounts">
        <div className="h-11 w-72 max-w-full rounded-chip bg-surface" />
        <div className="h-10 w-48 rounded-control bg-surface" />
        <div className="h-[200px] rounded-card bg-surface" />
        <div className="h-40 rounded-card bg-surface" />
      </div>
    )
  }

  if (loadFailed(accountsQuery, historyQuery)) {
    return (
      <div className="rounded-card border border-line bg-surface">
        <LoadError
          title="Could not load your accounts"
          onRetry={() => retryFailed(accountsQuery, historyQuery)}
        />
      </div>
    )
  }

  if (!accounts?.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-card border border-line bg-surface px-5 py-10 text-center">
        <Wallet className="h-6 w-6 text-muted" aria-hidden="true" />
        <p className="text-lg font-semibold text-text">No accounts yet</p>
        <p className="max-w-sm text-sm text-muted">
          Connect a bank,{' '}
          <Link href="/settings/import" className="text-accent hover:text-accent-hover">
            import a CSV
          </Link>{' '}
          or{' '}
          <Link href="/settings/accounts" className="text-accent hover:text-accent-hover">
            add an account by hand
          </Link>{' '}
          to see balances and net worth here.
        </p>
        <PlaidLinkButton onSuccess={handlePlaidConnected} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 lg:gap-4">
      {noBalances ? (
        <div className="rounded-card border border-line bg-surface">
          <EmptyState
            icon={Landmark}
            title="No balances yet"
            description="Enter each account’s balance under Month-end balances to see your net worth here."
            action={
              <a
                href="#month-end-balances"
                className="inline-flex min-h-11 items-center font-medium text-accent hover:text-accent-hover"
              >
                Enter month-end balances
              </a>
            }
          />
        </div>
      ) : (
        <>
          <div className="min-w-0">
            <Segmented options={FILTERS} value={filter} onChange={setFilter} />
          </div>

          <div className="flex flex-col gap-1.5 px-2 pt-3 lg:px-0">
            <span className="flex items-center gap-1">
              <span className="text-[32px] leading-tight font-semibold tracking-[-0.02em] text-text tabular-nums lg:text-4xl">
                <PrivateBalance>{formatSignedAmount(headline)}</PrivateBalance>
              </span>
              <HideBalancesButton />
            </span>
            {change != null ? (
              <Change
                amount={change}
                pct={changePct}
                liability={liabilityFilter}
                label={rangeDef.phrase}
              />
            ) : (
              <span className="text-[15px] text-muted">No earlier balance to compare yet</span>
            )}
            <ExchangeRateNotice />
          </div>

          <div className="-mx-3 lg:mx-0">
            <NetWorthChart
              data={ranged}
              height={220}
              tone={
                change == null
                  ? undefined
                  : (liabilityFilter ? change <= 0 : change >= 0)
                    ? 'positive'
                    : 'negative'
              }
            />
          </div>

          <div
            role="group"
            aria-label="Chart range"
            className="grid grid-cols-6 gap-1 rounded-chip border border-line bg-surface p-1 lg:max-w-md"
          >
            {RANGES.map((r) => (
              <button
                key={r.value}
                type="button"
                aria-pressed={range === r.value}
                onClick={() => setRange(r.value)}
                className={cn(
                  'min-h-11 rounded-chip text-sm transition-colors',
                  range === r.value
                    ? 'bg-surface-3 font-semibold text-text'
                    : 'text-muted hover:text-text'
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
        </>
      )}

      <div className="mt-1 grid gap-3 lg:grid-cols-2 lg:items-start lg:gap-4">
        {visibleGroups.map((group) => {
          const base = group.liability ? totalLiabilities : totalAssets
          const share = base > 0 ? Math.round((group.total / base) * 100) : null
          const groupChange = prevEntry ? group.total - sumTypes(prevEntry, [group.type]) : null
          const collapsed = groupsOpen.isCollapsed(group.type)
          return (
            <section
              key={group.type}
              aria-labelledby={`group-${group.type}`}
              className="flex min-w-0 flex-col rounded-card border border-line bg-surface"
            >
              <h2 id={`group-${group.type}`}>
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  aria-controls={`group-rows-${group.type}`}
                  onClick={() => groupsOpen.toggle(group.type)}
                  className={cn(
                    'flex min-h-[68px] w-full items-start justify-between gap-3 rounded-card px-5 py-[18px] text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none',
                    !collapsed && 'rounded-b-none border-b border-line'
                  )}
                >
                  <span className="flex min-w-0 items-start gap-2">
                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        'mt-1 h-5 w-5 shrink-0 text-muted transition-transform',
                        collapsed && '-rotate-90'
                      )}
                    />
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="text-lg font-semibold text-text">
                        {group.title}
                        {collapsed ? (
                          <span className="ml-2 text-sm font-normal text-muted">
                            {group.rows.length} {group.rows.length === 1 ? 'account' : 'accounts'}
                          </span>
                        ) : null}
                      </span>
                      {groupChange != null ? (
                        <span className="text-[13px] font-normal">
                          <Change
                            amount={groupChange}
                            pct={null}
                            liability={group.liability}
                            label="this month"
                            small
                          />
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    {group.rows.some((r) => r.balance != null) ? (
                      <span className="text-lg font-semibold text-text tabular-nums">
                        <PrivateBalance>{formatSignedAmount(group.total)}</PrivateBalance>
                      </span>
                    ) : (
                      <span className="text-[15px] font-normal text-muted">No balance</span>
                    )}
                    {share != null ? (
                      <span className="text-[13px] font-normal text-muted">
                        {share}% of {group.liability ? 'liabilities' : 'assets'}
                      </span>
                    ) : null}
                  </span>
                </button>
              </h2>
              <ul
                id={`group-rows-${group.type}`}
                hidden={collapsed}
                className="divide-y divide-line"
              >
                {group.rows.map(({ account, balance, sync }) => {
                  const institution = account.institution || account.name
                  const detail = [account.institution, account.subtype].filter(Boolean).join(' · ')
                  return (
                    <li
                      key={account.id}
                      className="flex min-h-[68px] items-center gap-3 px-5 py-2.5"
                    >
                      <AccountBadge
                        institution={institution}
                        label={account.institution ?? 'Manual account'}
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[15px] font-medium text-text">
                          {account.name}
                        </span>
                        {sync.warning ? (
                          <span className="truncate text-[13px] text-negative">
                            <span aria-hidden="true">! </span>
                            {sync.warning}
                          </span>
                        ) : detail ? (
                          <span className="truncate text-[13px] text-muted">{detail}</span>
                        ) : null}
                      </div>
                      {sync.warning && sync.item ? (
                        <ReconnectButton plaidItemId={sync.item.id} name={account.name} />
                      ) : (
                        <div className="flex shrink-0 flex-col items-end gap-0.5">
                          {balance != null ? (
                            <PrivateBalance>
                              <Amount
                                value={balance}
                                currency={account.currency || 'CAD'}
                                className="text-[15px] font-medium text-text"
                              />
                            </PrivateBalance>
                          ) : (
                            <span className="text-[15px] text-muted">No balance</span>
                          )}
                          <span className="text-xs text-faint">
                            {sync.item
                              ? sync.lastSynced
                                ? timeAgo(sync.lastSynced, now)
                                : 'Not synced yet'
                              : 'Manual'}
                          </span>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>

      <div className="mt-1 flex flex-col gap-3 lg:mt-2 lg:gap-4">
        <div id="month-end-balances" className="scroll-mt-20">
          <BalanceEditor accounts={accounts} history={history ?? []} />
        </div>
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface px-5 py-[18px] sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-lg font-semibold text-text">Add an account</h2>
            <p className="text-sm text-muted">
              Connect a bank,{' '}
              <Link href="/settings/import" className="text-accent hover:text-accent-hover">
                import a CSV
              </Link>{' '}
              or{' '}
              <Link href="/settings/accounts" className="text-accent hover:text-accent-hover">
                manage accounts by hand
              </Link>
              .
            </p>
          </div>
          <PlaidLinkButton onSuccess={handlePlaidConnected} />
        </section>
      </div>
    </div>
  )
}
