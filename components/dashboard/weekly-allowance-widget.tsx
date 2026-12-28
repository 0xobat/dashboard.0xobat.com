'use client'

import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'
import { Amount } from '@/components/ui/amount'
import { ProgressBar } from '@/components/ui/progress-bar'
import { WidgetCard } from '@/components/ui/widget-card'
import { useWeeklyAllowance } from '@/hooks/use-weekly-allowance'
import type { WeeklyAllowance } from '@/lib/finance/weekly-allowance'
import { WidgetEmpty, WidgetError, WidgetLoading } from './widget-states'

/** "Mon" for a YYYY-MM-DD day, read as a calendar day (no time zone shift). */
function weekday(day: string): string {
  return new Date(`${day}T00:00:00.000Z`).toLocaleDateString('en-CA', {
    weekday: 'short',
    timeZone: 'UTC',
  })
}

/** "Mon–Sun" for a full week; the days this month holds when the week spans two months. */
export function windowLabel(a: Pick<WeeklyAllowance, 'windowStart' | 'windowEnd'>): string {
  const start = weekday(a.windowStart)
  const end = weekday(a.windowEnd)
  return a.windowStart === a.windowEnd ? `${start} only` : `${start}–${end}`
}

/** Monday normally; the 1st when the month ends mid-week. */
export function resetLabel(resetsOn: string): string {
  return resetsOn.endsWith('-01') && weekday(resetsOn) !== 'Mon'
    ? 'resets on the 1st'
    : 'resets Monday'
}

/** The rows the spent figure sums: flexible spending from the window start to today. */
export function weekTransactionsHref(a: Pick<WeeklyAllowance, 'windowStart' | 'today'>): string {
  return `/transactions?section=flexible&from=${a.windowStart}&to=${a.today}`
}

/** "$X spent this week", or "+$X back this week" when refunds outweigh spending. */
function WeekSpent({ value }: { value: number }) {
  if (value < 0) {
    return (
      <span className="text-positive">
        <Amount value={Math.abs(value)} signed /> back this week
      </span>
    )
  }
  return (
    <span className="text-muted">
      <Amount value={value} /> spent this week
    </span>
  )
}

function Body({ a }: { a: WeeklyAllowance }) {
  const daysLeft = a.daysLeftInWeek === 1 ? 'Last day' : `${a.daysLeftInWeek} days left`

  return (
    <Link
      href={weekTransactionsHref(a)}
      className="flex flex-col gap-4 rounded-b-card px-5 pt-4 pb-[18px] hover:bg-surface-2"
    >
      <div className="flex flex-col gap-1">
        {a.over ? (
          <span className="inline-flex flex-wrap items-center gap-x-2 text-[28px] font-semibold text-negative lg:text-4xl">
            <AlertTriangle size={24} aria-hidden="true" className="shrink-0" />
            <span>
              Over by <Amount value={Math.abs(a.left)} />
            </span>
          </span>
        ) : (
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[28px] font-semibold lg:text-4xl">
              <Amount value={a.left} />
            </span>
            <span className="text-[15px] text-muted">this week at your pace</span>
          </span>
        )}
        <span className="text-[13px] text-muted">
          {a.over ? (
            "This month's flexible budget is used up."
          ) : (
            <>
              <Amount value={a.perDay} /> a day for the rest of the month
            </>
          )}
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <ProgressBar
          label="Flexible budget spent this month"
          value={Math.max(0, a.spentThisMonth)}
          max={a.flexibleAvailable}
          tone="positive"
          overLimit
        />
        <span className="text-[13px] text-muted">
          <Amount value={a.spentThisMonth} /> of <Amount value={a.flexibleAvailable} /> spent this
          month
        </span>
      </div>

      <div className="flex flex-col gap-1 text-[13px]">
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-muted">
            {windowLabel(a)} · {resetLabel(a.resetsOn)}
          </span>
          <span className="shrink-0 whitespace-nowrap text-muted">{daysLeft}</span>
        </div>
        <WeekSpent value={a.spentThisWeek} />
      </div>
    </Link>
  )
}

/** Left to spend this week from the flexible budget (lib/finance/weekly-allowance.ts). */
export function WeeklyAllowanceWidget() {
  const { data, isLoading, refetch } = useWeeklyAllowance()

  let body: React.ReactNode
  if (isLoading) {
    body = <WidgetLoading height="h-28" />
  } else if (!data) {
    body = (
      <WidgetError message="Could not load this week's spending." onRetry={() => void refetch()} />
    )
  } else if (data.status === 'no-budget') {
    body = (
      <WidgetEmpty
        message="Set a flexible budget to see what is left to spend each week."
        actionLabel="Set up your budget"
        actionHref="/budget"
      />
    )
  } else {
    body = <Body a={data} />
  }

  return (
    <WidgetCard title="This week" subtitle="Flexible spending" flush>
      {body}
    </WidgetCard>
  )
}
