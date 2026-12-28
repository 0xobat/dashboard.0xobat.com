'use client'

import { ExchangeRateNotice } from '@/components/finance/exchange-rate-notice'
import { useState } from 'react'
import { Plus, Repeat } from 'lucide-react'
import { AppShell } from '@/components/shell/app-shell'
import { Amount } from '@/components/ui/amount'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { PageSection } from '@/components/ui/page-section'
import { Skeleton } from '@/components/ui/skeleton'
import { RecurringList } from '@/components/recurring/recurring-list'
import { StreamEditDialog } from '@/components/recurring/stream-edit-dialog'
import { SuggestionsSection } from '@/components/recurring/suggestions-section'
import { monthName } from '@/components/dashboard/format'
import { useCurrentMonth } from '@/hooks/use-finance-reports'
import { useRecurring } from '@/hooks/use-recurring'
import type { RecurringItem } from '@/actions/finance/recurring'

export default function RecurringPage() {
  const month = useCurrentMonth()
  const { data, isLoading, refetch } = useRecurring(month)
  const [editing, setEditing] = useState<RecurringItem | null>(null)
  const [adding, setAdding] = useState(false)

  let body: React.ReactNode
  if (isLoading) {
    body = (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading recurring">
        <Skeleton className="h-24 rounded-card" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    )
  } else if (!data) {
    body = (
      <div className="rounded-card border border-line bg-surface">
        <LoadError title="Could not load recurring payments" onRetry={() => void refetch()} />
      </div>
    )
  } else if (data.income.length + data.expenses.length === 0) {
    body = (
      <div className="rounded-card border border-line bg-surface">
        <EmptyState
          icon={Repeat}
          title="No recurring payments yet"
          description="Add a bill, or accept a suggestion below, to start tracking it."
          action={
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-control bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Plus className="size-4" aria-hidden="true" />
              Add a bill
            </button>
          }
        />
      </div>
    )
  } else {
    body = (
      <>
        <section className="flex flex-col gap-1 rounded-card border border-line bg-surface px-5 py-4">
          <span className="text-sm text-muted">Still due this month</span>
          <Amount
            value={data.stillDue}
            className="text-[28px] font-semibold text-text lg:text-4xl"
          />
          {data.totalCount > 0 && (
            <span className="text-[13px] text-muted">
              {data.paidCount} of {data.totalCount} bills paid in {monthName(month)}
            </span>
          )}
        </section>
        {data.income.length > 0 && (
          <PageSection title="Income">
            <RecurringList items={data.income} onEdit={setEditing} />
          </PageSection>
        )}
        {data.expenses.length > 0 && (
          <PageSection title="Expenses">
            <RecurringList items={data.expenses} onEdit={setEditing} />
          </PageSection>
        )}
      </>
    )
  }

  return (
    <AppShell
      title="Recurring"
      actions={
        <button
          type="button"
          onClick={() => setAdding(true)}
          aria-label="Add a bill"
          className="inline-flex size-11 items-center justify-center rounded-control text-text transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Plus className="size-5" aria-hidden="true" />
        </button>
      }
    >
      <div className="flex max-w-3xl flex-col gap-6">
        <ExchangeRateNotice />
        {body}
        <SuggestionsSection />
      </div>
      <StreamEditDialog
        stream={editing}
        adding={adding}
        onClose={() => {
          setEditing(null)
          setAdding(false)
        }}
      />
    </AppShell>
  )
}
