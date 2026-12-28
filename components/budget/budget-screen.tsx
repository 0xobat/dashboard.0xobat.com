'use client'

import { ExchangeRateNotice } from '@/components/finance/exchange-rate-notice'
import { useTimeZone } from '@/hooks/use-profile'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Wallet } from 'lucide-react'
import { AppShell } from '@/components/shell/app-shell'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { monthName } from '@/components/dashboard/format'
import { useBudgetMonth } from '@/hooks/use-budget'
import { useGoals } from '@/hooks/use-goals'
import { useCollapsed } from '@/hooks/use-collapsed'
import { addMonths } from '@/lib/finance/budget'
import { formatCurrencyPrecise } from '@/lib/finance/format'
import { bucketCollapsed } from '@/lib/finance/budget-buckets'
import { goalsByCategory } from '@/lib/finance/goal-contribution'
import { dayInZone } from '@/lib/finance/weekly-allowance'
import { BudgetBucketCard } from './budget-bucket-card'
import { BudgetSummaryLine } from './budget-summary-line'

/** Spending opens first; the other buckets start collapsed. */
const START_COLLAPSED = ['FIXED', 'BUILD', 'GOALS']

const NAV_BUTTON =
  'flex h-11 w-11 items-center justify-center rounded-[10px] border border-line text-muted hover:bg-surface-2 hover:text-text'

function monthLabel(month: string): string {
  return `${monthName(month)} ${month.slice(0, 4)}`
}

function MonthSwitcher({
  month,
  current,
  onChange,
}: {
  month: string
  current: string
  onChange: (m: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-label="Previous month"
        className={NAV_BUTTON}
        onClick={() => onChange(addMonths(month, -1))}
      >
        <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <h2 className="min-w-[9.5rem] px-1 text-center text-[15px] font-medium" aria-live="polite">
        {monthLabel(month)}
      </h2>
      <button
        type="button"
        aria-label="Next month"
        className={NAV_BUTTON}
        onClick={() => onChange(addMonths(month, 1))}
      >
        <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {month !== current ? (
        <button
          type="button"
          className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-accent hover:text-accent-hover"
          onClick={() => onChange(current)}
        >
          This month
        </button>
      ) : null}
    </div>
  )
}

function UncategorizedNote({
  month,
  loose,
}: {
  month: string
  loose: { count: number; total: number }
}) {
  return (
    <p className="rounded-card border border-line bg-surface px-5 py-3 text-sm leading-relaxed text-muted">
      <span className="text-text">
        {loose.count} {loose.count === 1 ? 'transaction' : 'transactions'} totalling{' '}
        {formatCurrencyPrecise(loose.total)} {loose.count === 1 ? 'is' : 'are'} uncategorised
      </span>{' '}
      and not counted in this budget.{' '}
      <Link
        href={`/transactions?month=${month}&uncategorized=true&direction=out`}
        className="inline-flex min-h-11 items-center font-medium text-accent hover:text-accent-hover"
      >
        Categorise them
      </Link>
    </p>
  )
}

function NoBudgetNote({ month }: { month: string }) {
  return (
    <div className="rounded-card border border-line bg-surface p-5">
      <p className="text-sm text-muted">
        No budget for {monthLabel(month)} yet. Type an amount in any row below; it carries into
        later months.
      </p>
    </div>
  )
}

export function BudgetScreen() {
  const timeZone = useTimeZone()
  const [now] = useState(() => new Date())
  const today = dayInZone(now, timeZone)
  // Null follows this month, so the screen moves with the user's time zone once it loads.
  const [picked, setMonth] = useState<string | null>(null)
  const month = picked ?? today.slice(0, 7)
  const { data, isLoading, refetch } = useBudgetMonth(month)
  const { data: goals } = useGoals()
  const linkedGoals = useMemo(() => goalsByCategory(goals ?? []), [goals])
  const bucketsOpen = useCollapsed('budget-buckets', START_COLLAPSED)
  // A month opened with no budget keeps its first-run layout for the visit, so
  // typing the first amount does not fold the bucket being typed in.
  const [firstRunMonth, setFirstRunMonth] = useState<string | null>(null)
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  if (data && !data.hasBudgets && firstRunMonth !== month) {
    setFirstRunMonth(month)
    setFolded({})
  }
  const firstRun = firstRunMonth === month

  let body: React.ReactNode
  if (isLoading) {
    body = (
      <div className="flex flex-col gap-4" aria-busy="true">
        <span className="sr-only">Loading</span>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-20 rounded-card bg-surface" aria-hidden="true" />
        ))}
      </div>
    )
  } else if (!data) {
    body = <LoadError title="Could not load the budget" onRetry={() => void refetch()} />
  } else if (data.buckets.every((s) => s.lines.length === 0)) {
    body = (
      <EmptyState
        icon={Wallet}
        title="No categories to budget"
        description="Budgets are set per category or category group."
        action={
          <Link
            href="/settings/categories"
            className="inline-flex min-h-11 items-center font-medium text-accent hover:text-accent-hover"
          >
            Set up categories
          </Link>
        }
      />
    )
  } else {
    body = (
      <>
        <BudgetSummaryLine data={data} today={today} />
        {!data.hasBudgets ? <NoBudgetNote month={month} /> : null}
        {data.uncategorized.count > 0 ? (
          <UncategorizedNote month={month} loose={data.uncategorized} />
        ) : null}
        <ExchangeRateNotice />
        {data.buckets.map((bucket) => {
          const collapsed = bucketCollapsed({
            firstRun,
            folded: folded[bucket.key],
            lines: bucket.lines.length,
            saved: bucketsOpen.isCollapsed(bucket.key),
          })
          return (
            <BudgetBucketCard
              key={`${firstRun ? month : ''}:${bucket.key}`}
              month={month}
              bucket={bucket}
              members={data.members}
              goals={linkedGoals}
              firstRun={firstRun}
              collapsed={collapsed}
              onToggle={() =>
                firstRun
                  ? setFolded((f) => ({ ...f, [bucket.key]: !collapsed }))
                  : bucketsOpen.toggle(bucket.key)
              }
            />
          )
        })}
      </>
    )
  }

  return (
    <AppShell title="Budget">
      <div className="flex max-w-[860px] flex-col gap-4">
        <MonthSwitcher month={month} current={today.slice(0, 7)} onChange={setMonth} />
        {body}
      </div>
    </AppShell>
  )
}
