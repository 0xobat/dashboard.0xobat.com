'use client'

import { WidgetCard } from '@/components/ui/widget-card'
import { Amount } from '@/components/ui/amount'
import { useRecurring } from '@/hooks/use-recurring'
import { shortDate } from '@/components/recurring/format'
import { WidgetEmpty, WidgetError, WidgetLoading } from './widget-states'

/** Bills still due this month and the next three of them. */
export function RecurringWidget({ month }: { month: string }) {
  const { data, isLoading, refetch } = useRecurring(month)
  const bills = data?.expenses ?? []
  const due = bills.filter((b) => !b.paid)

  let body: React.ReactNode
  if (isLoading) {
    body = <WidgetLoading height="h-28" />
  } else if (!data) {
    body = <WidgetError message="Could not load recurring bills." onRetry={() => void refetch()} />
  } else if (bills.length === 0) {
    body = (
      <WidgetEmpty
        message="No recurring bills tracked yet."
        actionLabel="Review suggestions"
        actionHref="/recurring"
      />
    )
  } else {
    body = (
      <div className="flex flex-col px-5 pt-4 pb-2">
        <p className="text-sm text-muted">
          <Amount value={data.stillDue} className="text-2xl font-semibold text-text" /> still due
          this month
        </p>
        {due.length === 0 ? (
          <p className="py-3 text-[15px] text-muted">Every bill this month is paid.</p>
        ) : (
          <ul className="mt-1">
            {due.slice(0, 3).map((b) => (
              <li
                key={b.id}
                className="flex min-h-11 items-center justify-between gap-3 border-b border-line text-sm last:border-b-0"
              >
                <span className="min-w-0 truncate">
                  {b.name} <span className="text-muted">· {shortDate(b.expectedDate)}</span>
                </span>
                <Amount value={Math.abs(b.amount)} className="shrink-0 font-medium" />
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  return (
    <WidgetCard
      title="Bills due this month"
      subtitle={
        data && data.totalCount > 0 ? `${data.paidCount} of ${data.totalCount} paid` : undefined
      }
      href="/recurring"
      flush
    >
      {body}
    </WidgetCard>
  )
}
