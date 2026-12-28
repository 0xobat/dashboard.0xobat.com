'use client'

import type { ReactNode } from 'react'
import type { BudgetMonthResult } from '@/actions/finance/budget'
import { finiteOrNull, formatRate, formatWhole } from '@/components/dashboard/format'
import { usePersonalRunway } from '@/hooks/use-runway'
import { buildRate, daysLeftIn } from '@/lib/finance/budget-buckets'
import { cn } from '@/lib/utils'

function Figure({
  value,
  label,
  negative,
}: {
  value: ReactNode
  label: string
  negative?: boolean
}) {
  return (
    <p className="flex items-baseline gap-1.5 whitespace-nowrap">
      <span className={cn('text-[22px] leading-tight font-semibold', negative && 'text-negative')}>
        {value}
      </span>
      <span className="text-[13px] text-muted">{label}</span>
    </p>
  )
}

function leftLabel(left: number, daysLeft: number | null): string {
  if (daysLeft === null) return left < 0 ? 'over in Spending' : 'left over in Spending'
  const days = daysLeft === 0 ? 'last day' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`
  return `${left < 0 ? 'over in Spending' : 'left to spend'}, ${days}`
}

/** Savings rate, what is left in Spending, and runway against its target. */
export function BudgetSummaryLine({ data, today }: { data: BudgetMonthResult; today: string }) {
  const runway = usePersonalRunway()
  const build = data.buckets.find((b) => b.key === 'BUILD')!.totals
  const spending = data.buckets.find((b) => b.key === 'SPENDING')!.totals
  const left = spending.remaining
  // With no Spending target there is nothing to be over, only what was spent.
  const targeted = spending.budget > 0 || spending.rolloverIn !== 0
  // Nothing can have landed in a month that has not started, so show its plan.
  const planned = data.month > today.slice(0, 7)
  const rate = buildRate(planned ? build.budget : build.actual, data.income)
  const months = finiteOrNull(runway.data?.runway?.months)
  // The user's own runway threshold (Runway › Thresholds), not a fixed figure.
  const target = finiteOrNull(runway.data?.settings?.minRunwayMonths)

  return (
    <section
      aria-label="Summary"
      className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 rounded-card border border-line bg-surface px-4 py-3.5 sm:px-6"
    >
      <Figure
        value={rate === null ? '—' : formatRate(rate)}
        label={planned ? 'planned savings (Build)' : 'saved (Build)'}
      />
      <Figure
        value={formatWhole(left)}
        label={
          targeted
            ? leftLabel(left, daysLeftIn(data.month, today))
            : `${left > 0 ? 'refunded' : 'spent'}, no Spending target`
        }
        negative={targeted && left < 0}
      />
      <Figure
        value={months === null ? '—' : months.toFixed(1)}
        label={
          target === null || target <= 0
            ? 'months runway today'
            : `of ${target} ${target === 1 ? 'month' : 'months'} runway today`
        }
      />
    </section>
  )
}
