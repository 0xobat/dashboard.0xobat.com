'use client'

import { HideBalancesButton, PrivateBalance } from '@/components/ui/private-balance'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer, YAxis } from 'recharts'
import { ExchangeRateNotice } from '@/components/finance/exchange-rate-notice'
import { WidgetCard } from '@/components/ui/widget-card'
import { useNWHistory } from '@/hooks/use-accounts'
import { useCurrentMonth } from '@/hooks/use-finance-reports'
import { useAccounts } from '@/hooks/use-accounts'
import {
  comparableMonthEnds,
  lastMonthEndBefore,
  liveNetWorth,
  netWorthChange,
  withTodayPoint,
} from '@/lib/finance/net-worth-live'
import { loadFailed, retryFailed } from '@/lib/query-state'
import { finiteOrNull, formatWhole, monthName } from './format'
import { WidgetEmpty, WidgetError, WidgetLoading } from './widget-states'

const POSITIVE = 'var(--positive)'
const POSITIVE_SOFT = 'var(--positive-soft)'

/**
 * Net worth today from account balances (the Accounts headline's sum), its
 * change since the last month-end, and month-ends over 12 months ending today.
 */
export function NetWorthWidget() {
  const historyQuery = useNWHistory(12)
  const accountsQuery = useAccounts()
  const history = historyQuery.data
  const accounts = accountsQuery.data
  const isLoading = historyQuery.isLoading || accountsQuery.isLoading

  const currentMonth = useCurrentMonth()
  const today = liveNetWorth(accounts ?? []).total

  // History arrives newest first; the chart reads oldest to newest.
  const monthEnds = comparableMonthEnds(history ?? [], currentMonth)
    .map((h) => ({ month: h.month, total: finiteOrNull(h.total) }))
    .filter((p): p is { month: string; total: number } => p.total !== null)
  const points = withTodayPoint(monthEnds, { month: currentMonth, total: finiteOrNull(today) })
  const latest = points[0]
  const delta = latest?.today
    ? netWorthChange(latest.total, lastMonthEndBefore(monthEnds, currentMonth))
    : null
  const series = [...points].reverse()

  let body: React.ReactNode
  if (isLoading) {
    body = <WidgetLoading height="h-32" />
  } else if (loadFailed(historyQuery, accountsQuery)) {
    body = (
      <WidgetError
        message="Could not load your net worth."
        onRetry={() => retryFailed(historyQuery, accountsQuery)}
      />
    )
  } else if (!latest) {
    // Accounts is where a bank connects, an account is added and balances are entered.
    body = accounts?.length ? (
      <WidgetEmpty
        message="No balances recorded yet."
        actionLabel="Enter month-end balances"
        actionHref="/accounts#month-end-balances"
      />
    ) : (
      <WidgetEmpty
        message="No balances recorded yet. Connect a bank, import a CSV or add an account by hand."
        actionLabel="Add an account"
        actionHref="/accounts"
      />
    )
  } else {
    const change = delta?.amount ?? null
    const pct = delta?.pct ?? null
    const up = change !== null && change >= 0
    body = (
      <>
        <div className="flex flex-col gap-1 px-5 pt-4">
          <span className="text-[28px] font-semibold tabular-nums lg:text-4xl">
            <PrivateBalance>
              {latest.total < 0 ? '−' : ''}
              {formatWhole(latest.total)}
            </PrivateBalance>
          </span>
          {change !== null ? (
            <span
              className={`inline-flex items-center gap-1 text-[13px] ${
                up ? 'text-positive' : 'text-negative'
              }`}
            >
              {up ? (
                <ArrowUp size={14} aria-hidden="true" />
              ) : (
                <ArrowDown size={14} aria-hidden="true" />
              )}
              <PrivateBalance>{formatWhole(change)}</PrivateBalance>
              {pct !== null && Number.isFinite(pct) ? ` (${Math.abs(pct).toFixed(1)}%)` : ''}{' '}
              {up ? 'up' : 'down'} since the end of {monthName(delta!.month)}
            </span>
          ) : (
            <span className="text-[13px] text-muted">
              {latest.today ? 'Today' : `As of the end of ${monthName(latest.month)}`}
            </span>
          )}
          <ExchangeRateNotice />
        </div>
        {series.length > 1 ? (
          <div
            className="mt-2.5 h-[90px] w-full lg:h-[100px]"
            role="img"
            aria-label={`Net worth over the last ${series.length} months, ${
              up ? 'rising' : 'falling'
            } most recently`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                <YAxis hide domain={['dataMin', 'dataMax']} />
                <Area
                  type="monotone"
                  dataKey="total"
                  stroke={POSITIVE}
                  strokeWidth={2.5}
                  fill={POSITIVE_SOFT}
                  fillOpacity={1}
                  isAnimationActive={false}
                  baseValue="dataMin"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="pb-4" />
        )}
      </>
    )
  }

  return (
    <WidgetCard
      title="Net worth"
      subtitle="Last 12 months"
      href="/accounts"
      action={<HideBalancesButton className="-my-2 -mr-2" />}
      flush
    >
      {body}
    </WidgetCard>
  )
}
