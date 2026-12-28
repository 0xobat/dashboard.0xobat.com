'use client'

import { useState } from 'react'
import { Amount } from '@/components/ui/amount'
import { RetryButton } from '@/components/ui/load-error'
import { PageSection } from '@/components/ui/page-section'
import { Skeleton } from '@/components/ui/skeleton'
import {
  useAcceptSuggestion,
  useIgnoreStream,
  useRecurringSuggestions,
} from '@/hooks/use-recurring'
import { errorText } from '@/lib/error-text'
import { ordinal } from './format'

/** Monthly streams the detector found that are not tracked yet. */
export function SuggestionsSection() {
  const { data, isLoading, refetch } = useRecurringSuggestions()
  const accept = useAcceptSuggestion()
  const ignore = useIgnoreStream()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const act = async (key: string, run: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await run()
    } catch (e) {
      setError(errorText(e, 'Could not save that'))
    } finally {
      setBusy(null)
    }
  }

  let body: React.ReactNode
  if (isLoading) {
    body = <Skeleton className="h-20 rounded-card" />
  } else if (!data) {
    body = (
      <div role="status" className="flex flex-col items-start gap-1 text-[15px]">
        <p className="text-muted">Could not check for suggestions.</p>
        <RetryButton onRetry={() => void refetch()} />
      </div>
    )
  } else if (data.length === 0) {
    body = (
      <p className="rounded-card border border-line bg-surface px-5 py-4 text-[15px] text-muted">
        Nothing new. Suggestions appear when the same payment lands three months in a row.
      </p>
    )
  } else {
    body = (
      <ul className="flex flex-col overflow-hidden rounded-card border border-line bg-surface">
        {data.map((s) => {
          const key = `${s.merchantKey}\u0000${s.accountId}`
          const pending = busy === key
          return (
            <li
              key={key}
              className="flex flex-col gap-3 border-b border-line px-4 py-3 last:border-b-0 sm:flex-row sm:items-center md:px-5"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[15px] font-medium text-text">{s.name}</span>
                <span className="truncate text-[13px] text-muted">
                  {[
                    `Around the ${ordinal(s.dayOfMonth)}`,
                    `${s.months} months in a row`,
                    s.accountName,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                <Amount
                  value={s.amount > 0 ? s.amount : Math.abs(s.amount)}
                  signed={s.amount > 0}
                  className="text-[15px] font-medium"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      act(key, () =>
                        ignore.mutateAsync([{ merchantKey: s.merchantKey, accountId: s.accountId }])
                      )
                    }
                    className="inline-flex min-h-11 items-center justify-center rounded-control border border-line-strong px-4 text-sm font-medium text-text transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
                  >
                    Ignore
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => act(key, () => accept.mutateAsync([s.merchantKey, s.accountId]))}
                    className="inline-flex min-h-11 items-center justify-center rounded-control bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
                  >
                    Accept
                  </button>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <PageSection title="Review suggestions">
      {body}
      {error && (
        <p role="alert" className="text-sm text-negative">
          {error}
        </p>
      )}
    </PageSection>
  )
}
