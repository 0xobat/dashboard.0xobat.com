'use client'

import Link from 'next/link'
import { PiggyBank } from 'lucide-react'
import { WidgetCard } from '@/components/ui/widget-card'
import { Amount } from '@/components/ui/amount'
import { EmptyState } from '@/components/ui/empty-state'
import { useSavingInvesting } from '@/hooks/use-saving'
import { formatRate, monthName } from './format'
import { WidgetError, WidgetLoading } from './widget-states'

/**
 * Saving and investing: this month's and last month's net saved plus
 * invested, and the savings rate over the 12 complete months.
 */
export function SavingWidget() {
  const { data, isLoading, refetch } = useSavingInvesting()

  const months = data?.months ?? []
  const now = months[months.length - 1]
  const last = months[months.length - 2]
  const put = (m: typeof now) => (m ? m.saved + m.invested : 0)

  return (
    <WidgetCard title="Saving and investing" href="/reports" subtitle="Reports" flush>
      {isLoading ? (
        <WidgetLoading height="h-20" />
      ) : !data ? (
        <WidgetError
          message="Could not load saving and investing."
          onRetry={() => void refetch()}
        />
      ) : !data.hasSavingAccounts ? (
        <EmptyState
          icon={PiggyBank}
          title="No savings accounts yet"
          description="Mark which accounts hold savings or investments."
          action={
            <Link
              href="/settings/accounts"
              className="inline-flex min-h-11 items-center font-medium text-accent"
            >
              Set account roles
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1 border-r border-line px-5 py-4">
            <span className="text-[13px] text-muted">Put away this month</span>
            <Amount value={put(now)} signed className="text-[22px] font-semibold sm:text-[26px]" />
            {last ? (
              <span className="text-xs text-muted">
                {monthName(last.month)} <Amount value={put(last)} signed />
              </span>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1 px-5 py-4">
            <span className="text-[13px] text-muted">Savings rate</span>
            {data.lastYear.savingsRate != null ? (
              <span className="text-[26px] font-semibold tabular-nums">
                {formatRate(data.lastYear.savingsRate)}
              </span>
            ) : (
              <span className="text-[26px] font-semibold text-muted">—</span>
            )}
            <span className="text-xs text-muted">Last 12 complete months</span>
          </div>
        </div>
      )}
    </WidgetCard>
  )
}
