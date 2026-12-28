'use client'

import { useTimeZone } from '@/hooks/use-profile'
import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { AppShell } from '@/components/shell/app-shell'
import {
  useCashflowSummary,
  useCategoryBreakdown,
  useSavingsRate,
  getCurrentMonth,
  getPreviousMonth,
  getNextMonth,
} from '@/hooks/use-finance-reports'
import { useUncategorizedCount } from '@/hooks/use-transactions'
import { usePlaidConnected, usePlaidItems, useSyncBanks } from '@/hooks/use-plaid'
import { useCategorizeUncategorized } from '@/hooks/use-categorize'
import { CashflowSection } from '@/components/reports/cashflow-section'
import { SavingSection } from '@/components/reports/saving-section'
import { RunwayWidget } from '@/components/dashboard/runway-widget'
import { GroupedBreakdown } from '@/components/finance/grouped-breakdown'
import { ExchangeRateNotice } from '@/components/finance/exchange-rate-notice'
import { PlaidLinkButton } from '@/components/finance/plaid-link-button'
import { LoadError, RetryButton } from '@/components/ui/load-error'
import { Segmented } from '@/components/ui/segmented'
import { Amount } from '@/components/ui/amount'
import { uncategorisedItems } from '@/lib/finance/breakdown'
import { dayInZone } from '@/lib/finance/weekly-allowance'
import { loadFailed, retryFailed } from '@/lib/query-state'
import { cn } from '@/lib/utils'

type Mode = 'cashflow' | 'spending' | 'income'

const MODE_OPTIONS: { value: Mode; label: string }[] = [
  { value: 'cashflow', label: 'Cash flow' },
  { value: 'spending', label: 'Spending' },
  { value: 'income', label: 'Income' },
]

/** Months shown in the bar chart, ending at the selected month. */
const CHART_MONTHS = 6

function finite(n: number | undefined | null): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}

function parseMonth(monthStr: string): Date | null {
  const [y, m] = monthStr.split('-').map(Number)
  if (!y || !m) return null
  return new Date(y, m - 1, 1)
}

function monthLabel(monthStr: string, style: 'short' | 'long' = 'long'): string {
  const d = parseMonth(monthStr)
  if (!d) return ''
  return d.toLocaleDateString('en-CA', {
    month: style === 'short' ? 'short' : 'long',
    ...(style === 'long' ? { year: 'numeric' } : {}),
  })
}

function periodLabel(monthStr: string, timeZone: string): string {
  const start = parseMonth(monthStr)
  if (!start) return ''
  const isCurrent = monthStr === getCurrentMonth(timeZone)
  const end = isCurrent
    ? new Date(`${dayInZone(new Date(), timeZone)}T00:00:00`)
    : new Date(start.getFullYear(), start.getMonth() + 1, 0)
  const fmt = (d: Date) => d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
  const range = `${fmt(start)} – ${fmt(end)}, ${start.getFullYear()}`
  return isCurrent ? `This month · ${range}` : range
}

function chartMonths(end: string): string[] {
  if (!end) return Array.from({ length: CHART_MONTHS }, () => '')
  const out = [end]
  while (out.length < CHART_MONTHS) out.unshift(getPreviousMonth(out[0]!))
  return out
}

const compactMoney = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  maximumFractionDigits: 0,
})

export default function ReportsPage() {
  // Null follows this month, so a month the user picked is never reset when
  // "this month" moves (the profile's time zone arriving, or midnight).
  const [picked, setMonth] = useState<string | null>(null)
  const [isHydrated, setIsHydrated] = useState(false)
  const [mode, setMode] = useState<Mode>('cashflow')

  const timeZone = useTimeZone()
  const currentMonth = getCurrentMonth(timeZone)
  // No month until hydration, to avoid a server/client mismatch.
  useEffect(() => {
    setIsHydrated(true)
  }, [])
  const month = isHydrated ? (picked ?? currentMonth) : ''

  const plaidQuery = usePlaidItems()
  const plaidItems = plaidQuery.data
  const syncTransactions = useSyncBanks()
  const [categorizeResult, setCategorizeResult] = useState<{
    categorized: number
    remaining: number
  } | null>(null)
  const categorize = useCategorizeUncategorized()

  const handlePlaidSuccess = usePlaidConnected()

  const handleCategorize = useCallback(
    (m: string) => {
      setCategorizeResult(null)
      categorize.mutate(m, {
        onSuccess: (data) => {
          setCategorizeResult(data)
          setTimeout(() => setCategorizeResult(null), 5000)
        },
      })
    },
    [categorize]
  )

  const hasPlaidItems = !!plaidItems && plaidItems.length > 0
  const lastSyncedAt = plaidItems
    ?.filter((item) => item.lastSyncedAt)
    .sort(
      (a, b) => new Date(b.lastSyncedAt!).getTime() - new Date(a.lastSyncedAt!).getTime()
    )[0]?.lastSyncedAt

  const itemsNeedingAttention =
    plaidItems?.filter((item) => item.status === 'ERROR' || item.status === 'REAUTH_REQUIRED') ?? []

  // Fixed number of hook calls (one per chart month) keeps hook order stable.
  const months = chartMonths(month)
  const m0 = useCashflowSummary(months[0]!)
  const m1 = useCashflowSummary(months[1]!)
  const m2 = useCashflowSummary(months[2]!)
  const m3 = useCashflowSummary(months[3]!)
  const m4 = useCashflowSummary(months[4]!)
  const m5 = useCashflowSummary(months[5]!)
  const monthQueries = [m0, m1, m2, m3, m4, m5]
  const summary = m5.data
  const summaryLoading = m5.isLoading

  const breakdownQuery = useCategoryBreakdown(month)
  const breakdown = breakdownQuery.data
  const { data: uncategorizedCount } = useUncategorizedCount(month)
  const savingsRateQuery = useSavingsRate()
  const savingsRate = savingsRateQuery.data

  const chartData = months.map((m, i) => {
    const data = monthQueries[i]!.data
    return {
      month: m,
      label: monthLabel(m, 'short'),
      income: data ? Math.max(0, finite(data.income)) : 0,
      expenses: data ? Math.max(0, finite(data.expense)) : 0,
      hasData: !!data,
    }
  })
  const chartHasValues = chartData.some((d) => d.income > 0 || d.expenses !== 0)

  const income = finite(summary?.income)
  // The Cash flow section's figures: investments are not expenses, and
  // uncategorised rows count by sign. Negative when refunds outweigh spending.
  const expenses = finite(summary?.expense)
  const netCashflow = finite(summary?.net)
  const breakdownItems = [...(breakdown ?? []), ...(summary ? uncategorisedItems(summary) : [])]

  const isLoading = !isHydrated || summaryLoading || breakdownQuery.isLoading
  // Missing figures would read as real zeros, so say they did not load instead.
  const monthFailed = loadFailed(m5, breakdownQuery)
  const chartFailed = loadFailed(...monthQueries)
  const atCurrentMonth = !month || month >= currentMonth

  const chartAria = chartHasValues
    ? `${mode === 'income' ? 'Income' : mode === 'spending' ? 'Spending' : 'Income and spending'} for the ${CHART_MONTHS} months ending ${monthLabel(month)}`
    : 'No income or spending recorded in the last six months'

  return (
    <AppShell title="Reports">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {itemsNeedingAttention.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4">
            <div className="flex min-w-0 items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-negative" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-[15px] font-medium text-text">
                  {itemsNeedingAttention.length === 1
                    ? 'A bank connection needs attention'
                    : `${itemsNeedingAttention.length} bank connections need attention`}
                </p>
                <p className="mt-0.5 text-sm text-muted">
                  {itemsNeedingAttention.map((i) => i.institutionName ?? 'Bank').join(', ')}: sync
                  is paused until you reconnect.
                </p>
              </div>
            </div>
            <Link
              href="/settings"
              className="inline-flex min-h-11 shrink-0 items-center rounded-control bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover"
            >
              Reconnect
            </Link>
          </div>
        )}

        <ExchangeRateNotice />

        <CashflowSection />

        <SavingSection />

        {/* Month navigator */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMonth(getPreviousMonth(month))}
            disabled={!month}
            aria-label="Previous month"
            className="inline-flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <span className="text-base font-semibold text-text" aria-live="polite">
            {monthLabel(month)}
          </span>
          <button
            type="button"
            onClick={() => {
              // Back on this month means following it again.
              const next = getNextMonth(month)
              setMonth(next >= currentMonth ? null : next)
            }}
            disabled={atCurrentMonth}
            aria-label="Next month"
            className="inline-flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex justify-center">
          <Segmented options={MODE_OPTIONS} value={mode} onChange={setMode} />
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-faint" aria-label="Loading" />
          </div>
        ) : (
          <>
            {uncategorizedCount !== undefined && uncategorizedCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-accent-soft p-4">
                <p className="min-w-0 text-[15px] text-text">
                  <span className="font-semibold text-accent">{uncategorizedCount}</span>{' '}
                  {uncategorizedCount === 1 ? 'transaction needs' : 'transactions need'} a category
                  this month
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {categorizeResult ? (
                    <span className="text-sm text-positive" role="status">
                      Categorized {categorizeResult.categorized}, {categorizeResult.remaining} left
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleCategorize(month)}
                      disabled={categorize.isPending}
                      className="inline-flex min-h-11 items-center gap-2 rounded-control border border-line-strong px-4 text-sm font-medium text-text hover:bg-surface-2 disabled:opacity-50"
                    >
                      {categorize.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                      )}
                      Auto-categorize
                    </button>
                  )}
                  <Link
                    href={`/transactions?uncategorized=true&month=${encodeURIComponent(month)}`}
                    className="inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover"
                  >
                    Review
                  </Link>
                </div>
              </div>
            )}

            {monthFailed ? (
              <section className="rounded-card border border-line bg-surface">
                <LoadError
                  title={`Could not load ${monthLabel(month)}`}
                  onRetry={() => retryFailed(...monthQueries, breakdownQuery)}
                />
              </section>
            ) : (
              <>
                {/* Income vs expenses chart */}
                <section className="rounded-card border border-line bg-surface px-2 pt-4 pb-2">
                  {chartFailed ? (
                    <LoadError
                      title="Could not load the last six months"
                      onRetry={() => retryFailed(...monthQueries)}
                    />
                  ) : chartHasValues ? (
                    <div role="img" aria-label={chartAria} className="h-[200px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={chartData}
                          barGap={2}
                          margin={{ top: 4, right: 8, bottom: 0, left: 8 }}
                        >
                          <CartesianGrid vertical={false} stroke="var(--line)" />
                          <XAxis
                            dataKey="label"
                            tickLine={false}
                            axisLine={false}
                            tick={{ fill: 'var(--faint)', fontSize: 11 }}
                          />
                          <Tooltip
                            cursor={{ fill: 'var(--surface-2)' }}
                            contentStyle={{
                              background: 'var(--surface-2)',
                              border: '1px solid var(--line)',
                              borderRadius: 12,
                              color: 'var(--text)',
                              fontSize: 13,
                            }}
                            labelStyle={{ color: 'var(--muted)' }}
                            formatter={(value, name) => [
                              compactMoney.format(Number(value) || 0),
                              name === 'income' ? 'Income' : 'Expenses',
                            ]}
                          />
                          {mode !== 'spending' && (
                            <Bar
                              dataKey="income"
                              name="income"
                              fill="var(--positive)"
                              radius={4}
                              maxBarSize={20}
                            />
                          )}
                          {mode !== 'income' && (
                            <Bar
                              dataKey="expenses"
                              name="expenses"
                              fill="var(--negative)"
                              radius={4}
                              maxBarSize={20}
                            />
                          )}
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <p className="px-3 py-8 text-center text-[15px] text-muted">
                      No income or spending in the last six months yet.
                    </p>
                  )}
                  {chartHasValues && !chartFailed && (
                    <div className="flex items-center justify-center gap-5 pb-2 text-[13px] text-muted">
                      {mode !== 'spending' && (
                        <span className="inline-flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 rounded-chip bg-positive"
                          />
                          Income
                        </span>
                      )}
                      {mode !== 'income' && (
                        <span className="inline-flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 rounded-chip bg-negative"
                          />
                          Expenses
                        </span>
                      )}
                    </div>
                  )}
                </section>

                {/* Summary */}
                <section className="flex flex-col rounded-card border border-line bg-surface px-5 pt-[18px] pb-1.5">
                  <h2 className="text-xl font-semibold text-text">Summary</h2>
                  <span className="pt-1 pb-2 text-sm text-muted">
                    {periodLabel(month, timeZone)}
                  </span>
                  <SummaryRow dot="bg-positive" label="Total income">
                    <Amount
                      value={income}
                      className={cn('font-medium', income < 0 ? 'text-negative' : 'text-positive')}
                    />
                  </SummaryRow>
                  <SummaryRow dot="bg-negative" label="Total expenses">
                    <Amount
                      value={expenses}
                      className={cn(
                        'font-medium',
                        expenses < 0 ? 'text-positive' : 'text-negative'
                      )}
                    />
                  </SummaryRow>
                  <SummaryRow dot="bg-faint" label="Net cash flow">
                    <Amount value={netCashflow} signed className="font-medium" />
                  </SummaryRow>
                  <SummaryRow
                    label="Savings rate"
                    hint={
                      loadFailed(savingsRateQuery)
                        ? 'Could not load'
                        : savingsRate && savingsRate.months > 0
                          ? `Average over the last ${savingsRate.months} complete ${savingsRate.months === 1 ? 'month' : 'months'}`
                          : 'Needs at least one complete month'
                    }
                    last
                  >
                    <span className="font-medium tabular-nums">
                      {savingsRate?.rate != null && Number.isFinite(savingsRate.rate)
                        ? `${savingsRate.rate < 0 ? '−' : ''}${Math.abs(savingsRate.rate).toFixed(1)}%`
                        : '—'}
                    </span>
                  </SummaryRow>
                </section>

                {mode !== 'spending' && (
                  <section className="flex flex-col rounded-card border border-line bg-surface">
                    <h2 className="px-5 pt-[18px] pb-3 text-xl font-semibold text-text">Income</h2>
                    <GroupedBreakdown breakdown={breakdownItems} kind="income" month={month} />
                  </section>
                )}

                {mode !== 'income' && (
                  <section className="flex flex-col rounded-card border border-line bg-surface">
                    <h2 className="px-5 pt-[18px] pb-3 text-xl font-semibold text-text">
                      Expenses
                    </h2>
                    <GroupedBreakdown breakdown={breakdownItems} kind="expense" month={month} />
                  </section>
                )}
              </>
            )}

            {/* Same runway view as Home and /runway (countsAsRunway over fixed costs). */}
            <RunwayWidget />

            {/* Bank connections */}
            <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-lg font-semibold text-text">Bank connections</h2>
                <span className="text-sm text-muted">
                  {loadFailed(plaidQuery)
                    ? 'Could not load your bank connections'
                    : lastSyncedAt
                      ? `Last synced ${new Date(lastSyncedAt).toLocaleString('en-CA', {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}`
                      : hasPlaidItems
                        ? 'Not synced yet'
                        : null}
                  {!loadFailed(plaidQuery) && !hasPlaidItems ? (
                    <>
                      No bank connected. Connect one here, or{' '}
                      <Link href="/settings/import" className="text-accent hover:text-accent-hover">
                        import a CSV
                      </Link>
                      .
                    </>
                  ) : null}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {hasPlaidItems && (
                  <button
                    type="button"
                    onClick={() => syncTransactions.mutate(undefined)}
                    disabled={syncTransactions.isPending}
                    className="inline-flex min-h-11 items-center gap-2 rounded-control border border-line-strong px-4 text-sm font-medium text-text hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {syncTransactions.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    )}
                    Sync now
                  </button>
                )}
                {loadFailed(plaidQuery) ? (
                  <RetryButton onRetry={() => retryFailed(plaidQuery)} />
                ) : (
                  <PlaidLinkButton
                    onSuccess={handlePlaidSuccess}
                    className="min-h-11 px-4 text-sm"
                  />
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </AppShell>
  )
}

function SummaryRow({
  dot,
  label,
  hint,
  last,
  children,
}: {
  dot?: string
  label: string
  hint?: string
  last?: boolean
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'flex min-h-[52px] items-center justify-between gap-3 py-2 text-base',
        !last && 'border-b border-line'
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        {dot ? (
          <span aria-hidden="true" className={cn('h-2.5 w-2.5 shrink-0 rounded-chip', dot)} />
        ) : (
          <span aria-hidden="true" className="w-2.5 shrink-0" />
        )}
        <span className="flex min-w-0 flex-col">
          <span className="text-text">{label}</span>
          {hint ? <span className="text-[13px] text-faint">{hint}</span> : null}
        </span>
      </span>
      <span className="shrink-0 whitespace-nowrap tabular-nums">{children}</span>
    </div>
  )
}
