'use client'

import { useTimeZone } from '@/hooks/use-profile'
import { useMemo } from 'react'
import { Amount } from '@/components/ui/amount'
import { ProgressBar } from '@/components/ui/progress-bar'
import { WidgetCard } from '@/components/ui/widget-card'
import { useBudgetMonth } from '@/hooks/use-budget'
import { paceFor, type BudgetLine } from '@/lib/finance/budget'
import { spendLines, spendTotals } from '@/lib/finance/budget-buckets'
import { WidgetEmpty, WidgetError, WidgetLoading } from './widget-states'

/** Share of a line's available budget at which it counts as near its limit. */
const NEAR_LIMIT = 0.8

/** The three expense lines most over or closest to their limit. */
function watchLines(lines: BudgetLine[]): BudgetLine[] {
  return lines
    .filter((l) => l.budget + l.rolloverIn > 0)
    .map((l) => ({ l, ratio: l.actual / (l.budget + l.rolloverIn) }))
    .filter((x) => x.ratio >= NEAR_LIMIT)
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 3)
    .map((x) => x.l)
}

/** This month's Fixed and Spending budget vs spent, with the pace line and the lines to watch. */
export function BudgetWidget({ month }: { month: string }) {
  const { data, isLoading, refetch } = useBudgetMonth(month)
  const today = useMemo(() => new Date(), [])
  const timeZone = useTimeZone()

  // Fixed and Spending only: money set aside in Build and Goals is not spending.
  const totals = data ? spendTotals(data.buckets) : null

  let body: React.ReactNode
  if (isLoading) {
    body = <WidgetLoading height="h-28" />
  } else if (!data || !totals) {
    body = <WidgetError message="Could not load the budget." onRetry={() => void refetch()} />
  } else if (totals.budget <= 0) {
    body = (
      <WidgetEmpty
        message="No budget for this month yet."
        actionLabel="Set up your budget"
        actionHref="/budget"
      />
    )
  } else {
    const available = totals.budget + totals.rolloverIn
    const spent = totals.actual
    const pace = paceFor({ budget: available, spent, today, month, timeZone })
    const lines = watchLines(spendLines(data.buckets))
    body = (
      <div className="flex flex-col gap-4 px-5 pt-4 pb-[18px]">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-[28px] font-semibold lg:text-4xl">
            <Amount value={spent} />
          </span>
          <span className="text-[13px] text-muted">
            spent of <Amount value={available} />
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <ProgressBar
            label="Budget spent"
            value={spent}
            max={available}
            tone="positive"
            overLimit
            paceMarker={pace.expected !== null ? pace.expected / available : undefined}
          />
          {pace.status ? (
            <span
              className={`text-[13px] ${pace.status === 'ahead' ? 'text-negative' : 'text-muted'}`}
            >
              {pace.status === 'ahead' ? 'Ahead of pace' : 'On pace'}: about{' '}
              <Amount value={pace.expected ?? 0} /> expected by today
            </span>
          ) : null}
        </div>
        {lines.length > 0 ? (
          <ul className="flex flex-col">
            {lines.map((l) => {
              const over = l.remaining < 0
              return (
                <li
                  key={l.key}
                  className="flex flex-col gap-1.5 border-t border-line py-2.5 first:border-t-0"
                >
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{l.name}</span>
                    <span
                      className={`shrink-0 whitespace-nowrap ${over ? 'text-negative' : 'text-muted'}`}
                    >
                      <Amount value={Math.abs(l.remaining)} /> {over ? 'over' : 'left'}
                    </span>
                  </div>
                  <ProgressBar
                    label={`${l.name} budget spent`}
                    value={l.actual}
                    max={l.budget + l.rolloverIn}
                    tone="blue"
                    overLimit
                    size="sm"
                  />
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-[13px] text-muted">No budget lines are near their limit.</p>
        )}
      </div>
    )
  }

  return (
    <WidgetCard title="Budget" subtitle="This month" href="/budget" flush>
      {body}
    </WidgetCard>
  )
}
