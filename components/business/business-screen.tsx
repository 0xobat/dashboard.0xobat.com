'use client'

import { PrivateBalance } from '@/components/ui/private-balance'
import { AlertTriangle, ExternalLink } from 'lucide-react'
import type { BusinessView } from '@/lib/finance/business'
import { Amount } from '@/components/ui/amount'
import { LoadError } from '@/components/ui/load-error'
import { PageSection } from '@/components/ui/page-section'
import { Skeleton } from '@/components/ui/skeleton'
import { WidgetCard } from '@/components/ui/widget-card'
import { monthName } from '@/components/dashboard/format'
import { useBusinessView } from '@/hooks/use-business'
import { BusinessEmpty } from './business-empty'
import { SnapshotTime, VENN_URL } from './snapshot-time'

export function OpenVennLink() {
  return (
    <a
      href={VENN_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-sm font-medium text-accent hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-accent"
    >
      Open Venn
      <ExternalLink size={14} aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  )
}

/** Business (spec §7): the latest Venn snapshot, its time always in view. */
export function BusinessScreen() {
  const { data, isLoading, refetch } = useBusinessView()

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading business">
        <Skeleton className="h-36 rounded-card" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="rounded-card border border-line bg-surface">
        <LoadError title="Could not load the business snapshot" onRetry={() => void refetch()} />
      </div>
    )
  }
  if (!data.snapshot) return <BusinessEmpty />

  return <BusinessFigures data={data} />
}

function FigureRow({
  label,
  value,
  detail,
}: {
  label: string
  value: number | null
  detail?: string
}) {
  return (
    <li className="flex min-h-14 items-center gap-3 border-b border-line px-5 py-2 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-[15px] text-text">{label}</span>
        {detail ? <span className="text-[13px] text-muted">{detail}</span> : null}
      </div>
      {value === null ? (
        <span className="shrink-0 text-sm text-muted">No snapshot this period yet</span>
      ) : (
        <Amount value={value} className="shrink-0 text-[15px]" />
      )}
    </li>
  )
}

function BusinessFigures({ data }: { data: BusinessView }) {
  const s = data.snapshot!
  const f = data.figures!
  const runway = data.runway
  const monthLabel = monthName(f.month)

  return (
    <div className="flex flex-col gap-8">
      {data.stale ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-card border border-negative/40 bg-negative-soft px-5 py-4 text-[15px] text-text"
        >
          <AlertTriangle size={20} className="mt-0.5 shrink-0 text-negative" aria-hidden="true" />
          <p>
            This snapshot is more than a day old, so the figures may have moved. The daily Venn job
            may have missed a run.
          </p>
        </div>
      ) : null}

      <WidgetCard title="Cash" action={<OpenVennLink />}>
        <div className="flex flex-col gap-2">
          <PrivateBalance>
            <Amount
              value={s.cash}
              className="text-[28px] leading-tight font-semibold lg:text-[36px]"
            />
          </PrivateBalance>
          <SnapshotTime takenAt={s.takenAt} ageHours={data.ageHours!} stale={data.stale} />
        </div>
      </WidgetCard>

      <PageSection title="This month and year" aside={f.isCurrentMonth ? monthLabel : undefined}>
        <ul className="flex flex-col rounded-card border border-line bg-surface">
          <FigureRow label="Spend this month" value={f.spendThisMonth} />
          <FigureRow label="Revenue this month" value={f.revenueThisMonth} />
          <FigureRow label={`Revenue ${f.year} to date`} value={f.revenueYearToDate} />
          <FigureRow
            label="Unpaid invoices"
            value={s.unpaidInvoices}
            detail={
              s.unpaidInvoiceCount === null
                ? undefined
                : `${s.unpaidInvoiceCount} ${s.unpaidInvoiceCount === 1 ? 'invoice' : 'invoices'}`
            }
          />
        </ul>
      </PageSection>

      <PageSection title="Top spend" aside={`${monthName(f.month)} to date`}>
        {s.topSpend.length === 0 ? (
          <div className="rounded-card border border-line bg-surface px-5 py-6 text-[15px] text-muted">
            No spend recorded in this snapshot.
          </div>
        ) : (
          <ul className="flex flex-col rounded-card border border-line bg-surface">
            {s.topSpend.map((t, i) => (
              <li
                key={`${i}-${t.label}`}
                className="flex min-h-12 items-center gap-3 border-b border-line px-5 py-2 last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate text-[15px]">{t.label}</span>
                <Amount value={t.amount} className="shrink-0 text-[15px]" />
              </li>
            ))}
          </ul>
        )}
      </PageSection>

      <WidgetCard title="Business runway" subtitle="Details" href="/runway">
        {runway === null || runway.burning === null ? (
          <p className="text-[15px] text-muted">
            The snapshot is missing a month, so there is no runway to show yet.
          </p>
        ) : runway.burning ? (
          <p className="text-[15px] text-muted">
            <span className="text-2xl font-semibold text-text tabular-nums">
              {runway.months.toFixed(1)}
            </span>{' '}
            {runway.months === 1 ? 'month' : 'months'} at <Amount value={runway.avgNetBurn} /> net
            burn a month
          </p>
        ) : (
          <p className="text-[15px] text-text">
            Not burning cash: money in covered money out over the last 3 months.
          </p>
        )}
      </WidgetCard>
    </div>
  )
}
