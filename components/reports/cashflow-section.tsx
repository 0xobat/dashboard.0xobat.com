'use client'

import { useTimeZone } from '@/hooks/use-profile'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, Loader2 } from 'lucide-react'
import { useCashflow } from '@/hooks/use-cashflow'
import { periodRange, type Period } from '@/lib/finance/report-period'
import { Segmented } from '@/components/ui/segmented'
import { Amount } from '@/components/ui/amount'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { CashflowBars } from './cashflow-bars'
import { CashflowSankey } from './cashflow-sankey'
import { CashflowList } from './cashflow-list'

const PERIODS: { value: Period; label: string }[] = [
  { value: 'this', label: 'This month' },
  { value: 'last', label: 'Last month' },
  { value: '3m', label: '3 months' },
  { value: '6m', label: '6 months' },
  { value: 'ytd', label: 'Year to date' },
]

function rangeLabel(from: string, to: string): string {
  const fmt = (s: string, year: boolean) =>
    new Date(`${s}T00:00:00.000Z`).toLocaleDateString('en-CA', {
      month: 'short',
      day: 'numeric',
      ...(year ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    })
  return `${fmt(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmt(to, true)}`
}

/** Cash flow at the top of Reports: monthly bars, then the period's Sankey. */
export function CashflowSection() {
  const [period, setPeriod] = useState<Period>('this')
  // Dates are set after hydration so server and client render the same markup.
  const [today, setToday] = useState<Date | null>(null)
  useEffect(() => setToday(new Date()), [])

  const timeZone = useTimeZone()
  const range = useMemo(
    () => (today ? periodRange(period, today, timeZone) : null),
    [period, today, timeZone]
  )
  const { data, isLoading, refetch } = useCashflow(range?.from ?? '', range?.to ?? '')

  // Signed sums from the server: the Sankey leaves out categories whose refunds
  // outweigh their charges, so its links cannot give the period totals.
  const totals = data?.totals ?? null

  const chartHasValues = !!data?.months.some((m) => m.income > 0 || m.expense > 0)
  const graphEmpty = !data || data.sankey.nodes.length === 0

  return (
    <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 md:p-5">
      <h2 className="text-xl font-semibold text-text">Cash flow</h2>

      {isLoading || !range ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-faint" aria-label="Loading" />
        </div>
      ) : !data ? (
        <LoadError title="Could not load cash flow" onRetry={() => void refetch()} />
      ) : (
        <>
          {chartHasValues ? (
            <CashflowBars months={data.months} />
          ) : (
            <p className="py-6 text-center text-[15px] text-muted">
              No income or spending in the last 12 months yet.
            </p>
          )}

          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <Segmented options={PERIODS} value={period} onChange={setPeriod} size="sm" />
            <span className="text-sm text-muted">{rangeLabel(range.from, range.to)}</span>

            {graphEmpty ? (
              <EmptyState
                icon={ArrowLeftRight}
                title="No cash flow in this period"
                description="Income and spending show here once transactions land in these dates."
                action={
                  <Link
                    href="/transactions"
                    className="inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover"
                  >
                    View transactions
                  </Link>
                }
              />
            ) : (
              <>
                {totals && (
                  <dl className="grid grid-cols-3 gap-2">
                    <div className="flex min-w-0 flex-col">
                      <dt className="text-[13px] text-muted">Income</dt>
                      <dd className="text-base font-semibold text-positive md:text-lg">
                        <Amount value={totals.income} signed />
                      </dd>
                    </div>
                    <div className="flex min-w-0 flex-col">
                      <dt className="text-[13px] text-muted">Spent</dt>
                      <dd className="text-base font-semibold text-text md:text-lg">
                        <Amount value={totals.expense} />
                      </dd>
                    </div>
                    <div className="flex min-w-0 flex-col">
                      <dt className="text-[13px] text-muted">
                        {totals.net >= 0 ? 'Saved' : 'From savings'}
                      </dt>
                      <dd className="text-base font-semibold md:text-lg">
                        <Amount value={totals.net} signed />
                      </dd>
                    </div>
                  </dl>
                )}
                <div className="hidden md:block">
                  <CashflowSankey graph={data.sankey} from={range.from} to={range.to} />
                </div>
                <CashflowList graph={data.sankey} from={range.from} to={range.to} />
              </>
            )}
          </div>
        </>
      )}
    </section>
  )
}
