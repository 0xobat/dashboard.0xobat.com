'use client'

import { AlertTriangle } from 'lucide-react'
import { WidgetCard } from '@/components/ui/widget-card'
import { snapshotAgeText } from '@/lib/finance/business'
import { useBusinessView } from '@/hooks/use-business'
import { formatWhole, monthName } from './format'
import { WidgetEmpty, WidgetError, WidgetLoading } from './widget-states'

/** The snapshot's age, as a warning once it is over a day old. */
export function SnapshotAge({ ageHours, stale }: { ageHours: number; stale: boolean }) {
  return stale ? (
    <span className="inline-flex items-center gap-1 text-xs text-negative">
      <AlertTriangle size={14} aria-hidden="true" />
      Snapshot {snapshotAgeText(ageHours)}, out of date
    </span>
  ) : (
    <span className="text-xs text-muted">Snapshot {snapshotAgeText(ageHours)}</span>
  )
}

/** Home: business spending this month from the latest Venn snapshot, with its age. */
export function BusinessWidget() {
  const { data, isLoading, refetch } = useBusinessView()

  let body: React.ReactNode
  if (isLoading) {
    body = <WidgetLoading height="h-20" />
  } else if (!data) {
    body = (
      <WidgetError message="Could not load business spending." onRetry={() => void refetch()} />
    )
  } else if (!data.snapshot || !data.figures) {
    body = (
      <WidgetEmpty
        message="No business snapshot yet. One arrives from the daily Venn job."
        actionLabel="Open business"
        actionHref="/business"
      />
    )
  } else {
    const f = data.figures
    body = (
      <div className="flex flex-col gap-1.5 px-5 pt-4 pb-[18px]">
        {f.spendThisMonth === null ? (
          <span className="text-[15px] text-muted">
            No snapshot this month yet; the last one was from {monthName(f.month)}.
          </span>
        ) : (
          <span className="text-[28px] font-semibold tabular-nums lg:text-4xl">
            {formatWhole(f.spendThisMonth)}
          </span>
        )}
        {f.revenueThisMonth !== null ? (
          <span className="text-[13px] text-muted tabular-nums">
            Revenue {formatWhole(f.revenueThisMonth)} this month
          </span>
        ) : null}
        <SnapshotAge ageHours={data.ageHours!} stale={data.stale} />
      </div>
    )
  }

  return (
    <WidgetCard title="Business spending" subtitle="This month" href="/business" flush>
      {body}
    </WidgetCard>
  )
}
