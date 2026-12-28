'use client'

import { ArrowDown, ArrowUp } from 'lucide-react'
import { WidgetCard } from '@/components/ui/widget-card'
import { ProgressBar } from '@/components/ui/progress-bar'
import { getPreviousMonth, useCashflowSummary } from '@/hooks/use-finance-reports'
import { spendingOfSummary } from '@/lib/finance/spending'
import { loadFailed, retryFailed } from '@/lib/query-state'
import { formatWhole, monthName } from './format'
import { WidgetEmpty, WidgetError, WidgetLoading } from './widget-states'

/** Reports' spending, less money set aside for goals. Investments are not spending. */
const spendingOf = spendingOfSummary

type Summary = ReturnType<typeof useCashflowSummary>['data']

/**
 * A month with no counted transactions: the loader returns zeros, not null,
 * for it, and has no row count, so every figure being zero is the sign.
 */
function isIdle(c: Summary): boolean {
  if (!c) return true
  return [c.income, c.expense, c.fixed, c.personal, c.investment, c.uncategorisedIn].every(
    (v) => !Number(v)
  )
}

/**
 * This month so far against all of last month. No daily series exists yet, so
 * there is no line chart: two totals, a comparison bar and the difference.
 */
export function SpendingWidget({ month }: { month: string }) {
  const previous = getPreviousMonth(month)
  const current = useCashflowSummary(month)
  const last = useCashflowSummary(previous)

  const thisSpent = spendingOf(current.data)
  const lastSpent = spendingOf(last.data)
  const loading = current.isLoading || last.isLoading

  const thisLabel = monthName(month)
  const lastLabel = monthName(previous)

  let body: React.ReactNode
  if (loading) {
    body = <WidgetLoading height="h-28" />
  } else if (loadFailed(current, last)) {
    // Either month missing would read as $0 and make the comparison wrong.
    body = (
      <WidgetError
        message="Could not load your spending."
        onRetry={() => retryFailed(current, last)}
      />
    )
  } else if (isIdle(current.data) && isIdle(last.data)) {
    body = (
      <WidgetEmpty
        message="No spending recorded yet."
        actionLabel="Go to transactions"
        actionHref="/transactions"
      />
    )
  } else {
    const t = Math.max(thisSpent ?? 0, 0)
    const l = Math.max(lastSpent ?? 0, 0)
    const diff = t - l
    const scale = Math.max(t, l)
    body = (
      <div className="flex flex-col gap-4 px-5 pt-4 pb-[18px]">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-[28px] font-semibold tabular-nums lg:text-4xl">
            {formatWhole(t)}
          </span>
          {l > 0 ? (
            <span
              className={`inline-flex items-center gap-1 text-[13px] ${
                diff <= 0 ? 'text-positive' : 'text-negative'
              }`}
            >
              {diff <= 0 ? (
                <ArrowDown size={14} aria-hidden="true" />
              ) : (
                <ArrowUp size={14} aria-hidden="true" />
              )}
              {formatWhole(diff)} {diff <= 0 ? 'less' : 'more'} than all of {lastLabel}
            </span>
          ) : null}
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between gap-3 text-[13px]">
              <span className="text-muted">{thisLabel} so far</span>
              <span className="tabular-nums">{formatWhole(t)}</span>
            </div>
            <ProgressBar
              label={`${thisLabel} spending so far`}
              value={t}
              max={scale}
              tone="accent"
              size="sm"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between gap-3 text-[13px]">
              <span className="text-muted">{lastLabel}</span>
              <span className="tabular-nums">{formatWhole(l)}</span>
            </div>
            <div className="h-1.5 w-full rounded-chip bg-surface-3" aria-hidden="true">
              <div
                className="h-1.5 rounded-chip bg-faint"
                style={{ width: `${scale > 0 ? Math.min(100, (l / scale) * 100) : 0}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <WidgetCard title="Spending" subtitle="This month vs last month" href="/reports" flush>
      {body}
    </WidgetCard>
  )
}
