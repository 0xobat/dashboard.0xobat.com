'use client'

import { AlertTriangle, Check } from 'lucide-react'
import { WidgetCard } from '@/components/ui/widget-card'
import { RetryButton } from '@/components/ui/load-error'
import { usePersonalRunway } from '@/hooks/use-runway'
import { useBusinessView } from '@/hooks/use-business'
import { useBusinessEnabled } from '@/hooks/use-profile'
import { RUNWAY_BLOCKERS } from '@/lib/finance/runway-blocker'
import { loadFailed } from '@/lib/query-state'
import { cn } from '@/lib/utils'
import { SnapshotAge } from './business-widget'
import { finiteOrNull } from './format'
import { WidgetLoading } from './widget-states'

export function RunwayWidget() {
  const personal = usePersonalRunway()
  // Business module off: personal only, and the snapshot is not asked for.
  const businessEnabled = useBusinessEnabled()
  const business = useBusinessView({ enabled: businessEnabled })
  const { data } = personal
  const isLoading = personal.isLoading || (businessEnabled && business.isLoading)
  const months = finiteOrNull(data?.runway.months)
  const fails = data?.guardrails.filter((g) => g.pass === false).length ?? 0
  const unanswered = data?.guardrails.some((g) => g.pass === null) ?? false

  return (
    <WidgetCard title="Runway" href="/runway" subtitle="Details" flush>
      {isLoading ? (
        <WidgetLoading height="h-20" />
      ) : (
        <div className={cn('grid', businessEnabled && 'grid-cols-2')}>
          <div
            className={cn(
              'flex min-w-0 flex-col gap-1 px-5 py-4',
              businessEnabled && 'border-r border-line'
            )}
          >
            <span className="text-[13px] text-muted">Personal</span>
            {loadFailed(personal) ? (
              <SideError onRetry={() => void personal.refetch()} />
            ) : months !== null ? (
              <>
                <span className="text-[26px] font-semibold tabular-nums">
                  {months.toFixed(1)}{' '}
                  <span className="text-sm font-normal text-muted">
                    {months === 1 ? 'month' : 'months'}
                  </span>
                </span>
                {fails === 0 && unanswered ? (
                  <span className="text-xs text-muted">Some guardrails have no answer yet</span>
                ) : fails === 0 ? (
                  <span className="inline-flex items-center gap-1 text-xs text-positive">
                    <Check size={14} aria-hidden="true" />
                    All guardrails pass
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-negative">
                    <AlertTriangle size={14} aria-hidden="true" />
                    {fails} {fails === 1 ? 'guardrail fails' : 'guardrails fail'}
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm text-muted">
                {RUNWAY_BLOCKERS[data?.blocker ?? 'no-accounts'].short}
              </span>
            )}
          </div>
          {businessEnabled ? (
            <div className="flex min-w-0 flex-col gap-1 px-5 py-4">
              <span className="text-[13px] text-muted">Business</span>
              {loadFailed(business) ? (
                <SideError onRetry={() => void business.refetch()} />
              ) : (
                <BusinessSide business={business.data} />
              )}
            </div>
          ) : null}
        </div>
      )}
    </WidgetCard>
  )
}

function SideError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="status" className="flex flex-col items-start text-sm">
      <span className="text-muted">Could not load</span>
      <RetryButton onRetry={onRetry} />
    </div>
  )
}

function BusinessSide({ business }: { business: ReturnType<typeof useBusinessView>['data'] }) {
  const r = business?.runway
  if (!business?.snapshot || !r) {
    return <span className="text-sm text-muted">No business snapshot yet</span>
  }
  return (
    <>
      {r.burning === true ? (
        <span className="text-[26px] font-semibold tabular-nums">
          {r.months.toFixed(1)}{' '}
          <span className="text-sm font-normal text-muted">
            {r.months === 1 ? 'month' : 'months'}
          </span>
        </span>
      ) : r.burning === false ? (
        <span className="text-[17px] leading-[39px] font-semibold">Not burning cash</span>
      ) : (
        <span className="text-sm text-muted">Snapshot is missing a month</span>
      )}
      <SnapshotAge ageHours={business.ageHours!} stale={business.stale} />
    </>
  )
}
