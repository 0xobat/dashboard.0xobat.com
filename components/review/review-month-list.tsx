'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CalendarCheck, CheckCircle2, ChevronLeft, ChevronRight, Circle } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { ListSkeleton } from '@/components/ui/loading-skeleton'
import { useReviewMonths } from '@/hooks/use-monthly-review'
import { paginate } from '@/lib/paginate'
import { cn } from '@/lib/utils'
import { reviewMonthLabel } from './format'

const PAGE_SIZE = 12

const PAGE_BUTTON =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-control px-3 text-sm font-medium text-text hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent'

/** Finished months, newest first, 12 to a page, each marked Reviewed or Not reviewed. */
export function ReviewMonthList() {
  const { data, isLoading, refetch } = useReviewMonths()
  const [page, setPage] = useState(0)

  if (isLoading) return <ListSkeleton items={6} />
  if (!data) {
    return <LoadError title="Could not load your reviews" onRetry={() => void refetch()} />
  }
  if (data.length === 0) {
    return (
      <EmptyState
        icon={CalendarCheck}
        title="No finished months yet"
        description="A month can be reviewed once it has ended."
        action={
          <Link href="/" className="font-medium text-accent">
            Back to dashboard
          </Link>
        }
      />
    )
  }

  const current = paginate(data, page, PAGE_SIZE)

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col overflow-hidden rounded-card border border-line bg-surface">
        {current.items.map((row) => (
          <li key={row.month} className="border-b border-line last:border-b-0">
            <Link
              href={`/review/${row.month}`}
              className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-surface-2"
            >
              <span className="min-w-0 grow truncate text-base text-text">
                {reviewMonthLabel(row.month)}
              </span>
              {row.reviewed ? (
                <span className="flex shrink-0 items-center gap-1.5 text-sm text-positive">
                  <CheckCircle2 size={16} aria-hidden="true" />
                  Reviewed
                </span>
              ) : (
                <span className="flex shrink-0 items-center gap-1.5 text-sm text-muted">
                  <Circle size={16} aria-hidden="true" />
                  Not reviewed
                </span>
              )}
              <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-faint" />
            </Link>
          </li>
        ))}
      </ul>
      {current.pageCount > 1 ? (
        <nav aria-label="Review pages" className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setPage(current.page - 1)}
            disabled={!current.hasPrevious}
            className={cn(PAGE_BUTTON, '-ml-3')}
          >
            <ChevronLeft size={18} aria-hidden="true" />
            Newer
          </button>
          <span className="text-sm text-muted" aria-live="polite">
            Page {current.page + 1} of {current.pageCount}
          </span>
          <button
            type="button"
            onClick={() => setPage(current.page + 1)}
            disabled={!current.hasNext}
            className={cn(PAGE_BUTTON, '-mr-3')}
          >
            Older
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </nav>
      ) : null}
    </div>
  )
}
