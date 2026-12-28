'use client'

import { PrivateBalance } from '@/components/ui/private-balance'
import { Hourglass } from 'lucide-react'
import type { BusinessView } from '@/lib/finance/business'
import { Amount } from '@/components/ui/amount'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { PageSection } from '@/components/ui/page-section'
import { Skeleton } from '@/components/ui/skeleton'
import { WidgetCard } from '@/components/ui/widget-card'
import { monthName } from '@/components/dashboard/format'
import { BusinessEmpty } from '@/components/business/business-empty'
import { OpenVennLink } from '@/components/business/business-screen'
import { SnapshotTime } from '@/components/business/snapshot-time'
import { useBusinessView } from '@/hooks/use-business'

const plural = (n: number) => (n === 1 ? 'month' : 'months')

/** Runway, Business tab (spec §7): Venn cash over the trailing 3-month net burn. */
export function BusinessRunway() {
  const { data, isLoading, refetch } = useBusinessView()

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading business runway">
        <Skeleton className="h-36 rounded-card" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="rounded-card border border-line bg-surface">
        <LoadError title="Could not load business runway" onRetry={() => void refetch()} />
      </div>
    )
  }
  if (!data.snapshot || !data.runway) return <BusinessEmpty title="No business runway yet" />

  return (
    <div className="flex flex-col gap-8">
      <Headline data={data} />
      <Inputs data={data} />
    </div>
  )
}

function Headline({ data }: { data: BusinessView }) {
  const r = data.runway!
  const s = data.snapshot!
  return (
    <WidgetCard title="Business runway" action={<OpenVennLink />}>
      <div className="flex flex-col gap-2">
        {r.burning === null ? (
          <EmptyState
            icon={Hourglass}
            className="py-4"
            title="Not enough months in the snapshot"
            description={`Business runway needs money in and out for ${r.missing
              .map((m) => monthName(m))
              .join(', ')}. The next daily snapshot should include them.`}
          />
        ) : r.burning ? (
          <>
            <span className="text-[28px] leading-tight font-semibold tabular-nums lg:text-[36px]">
              {r.months.toFixed(1)}{' '}
              <span className="text-base font-normal text-muted">{plural(r.months)}</span>
            </span>
            <p className="text-sm text-muted">
              <PrivateBalance>
                <Amount value={r.cash} />
              </PrivateBalance>{' '}
              of cash over <Amount value={r.avgNetBurn} /> a month of net burn
            </p>
          </>
        ) : (
          <>
            <span className="text-[24px] leading-tight font-semibold lg:text-[28px]">
              Not burning cash
            </span>
            <p className="text-sm text-muted">
              Money in covered money out on average over the last 3 complete months, so there is no
              runway to count down. Cash is{' '}
              <PrivateBalance>
                <Amount value={r.cash} />
              </PrivateBalance>
              .
            </p>
          </>
        )}
        <SnapshotTime takenAt={s.takenAt} ageHours={data.ageHours!} stale={data.stale} />
      </div>
    </WidgetCard>
  )
}

function Inputs({ data }: { data: BusinessView }) {
  const r = data.runway!
  if (r.burning === null) return null
  return (
    <PageSection title="Net burn" aside="Last 3 complete months">
      <div className="flex flex-col rounded-card border border-line bg-surface">
        <div className="hidden min-h-10 items-center gap-3 border-b border-line px-5 text-[13px] text-muted md:flex">
          <span className="flex-1">Month</span>
          <span className="w-28 text-right">Money in</span>
          <span className="w-28 text-right">Money out</span>
          <span className="w-28 text-right">Net burn</span>
        </div>
        <ul>
          {r.window.map((m) => (
            <li
              key={m.month}
              className="flex flex-col gap-1 border-b border-line px-5 py-3 last:border-b-0 md:min-h-12 md:flex-row md:items-center md:gap-3 md:py-2"
            >
              <span className="flex-1 text-[15px]">{monthName(m.month)}</span>
              <span className="flex justify-between text-[13px] text-muted md:w-28 md:justify-end md:text-[15px] md:text-text">
                <span className="md:sr-only">Money in</span>
                <Amount value={m.moneyIn} signed />
              </span>
              <span className="flex justify-between text-[13px] text-muted md:w-28 md:justify-end md:text-[15px] md:text-text">
                <span className="md:sr-only">Money out</span>
                <Amount value={m.moneyOut} />
              </span>
              <span className="flex justify-between text-[13px] md:w-28 md:justify-end md:text-[15px]">
                <span className="text-muted md:sr-only">Net burn</span>
                {m.netBurn > 0 ? (
                  <Amount value={m.netBurn} />
                ) : (
                  <span className="text-positive">
                    <Amount value={-m.netBurn} signed /> kept
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
        <div className="flex min-h-12 items-center gap-3 border-t border-line px-5 py-2 font-medium">
          <span className="flex-1">Average net burn a month</span>
          {r.avgNetBurn > 0 ? (
            <Amount value={r.avgNetBurn} className="text-[15px]" />
          ) : (
            <span className="text-[15px] text-positive">None</span>
          )}
        </div>
      </div>
    </PageSection>
  )
}
