'use client'

import { useTimeZone } from '@/hooks/use-profile'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  CalendarCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Unlock,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { CardSkeleton } from '@/components/ui/loading-skeleton'
import { Textarea } from '@/components/ui/textarea'
import { WidgetCard } from '@/components/ui/widget-card'
import {
  useMarkReviewed,
  useMonthClose,
  useMonthlyReview,
  useRecalculateReview,
  useReopenReview,
} from '@/hooks/use-monthly-review'
import type { MonthlyReviewView } from '@/actions/finance/monthly-review'
import type { ReviewFigures } from '@/lib/finance/monthly-review'
import { isReviewableMonth, markBlockers } from '@/lib/finance/month-close-view'
import { monthInZone } from '@/lib/finance/snapshot-months'
import { cn } from '@/lib/utils'
import { reviewMonthLabel } from './format'
import {
  BalancesStep,
  BudgetStep,
  CategoriesStep,
  GoalsStep,
  NetWorthStep,
  TotalsStep,
} from './review-steps'

const STEP_TITLES = [
  'Balances',
  'Totals vs last month',
  'Biggest categories and changes',
  'Budget hits and misses',
  'Net worth change',
  'Goal progress',
  'Notes',
] as const

/** Seven-step review of a finished month: one step per screen on phone, one page on desktop. */
export function ReviewWalkthrough({ month }: { month: string }) {
  const { data, isLoading, refetch } = useMonthlyReview(month)
  const timeZone = useTimeZone()

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    )
  }
  if (!data && isReviewableMonth(month, monthInZone(new Date(), timeZone))) {
    return <LoadError title="Could not load this review" onRetry={() => void refetch()} />
  }
  if (!data) {
    return (
      <EmptyState
        icon={CalendarCheck}
        title="This month can't be reviewed"
        description="Only a finished month that holds your data can be reviewed."
        action={
          <Link href="/review" className="font-medium text-accent">
            All months
          </Link>
        }
      />
    )
  }
  return <Walkthrough key={data.month} review={data} />
}

function Walkthrough({ review }: { review: MonthlyReviewView }) {
  const { month } = review
  const [step, setStep] = useState(0)
  // Null until something is typed, so the field follows the saved notes and what
  // was typed survives a reopen.
  const [draft, setDraft] = useState<string | null>(null)
  const notes = draft ?? review.notes
  const [fresh, setFresh] = useState<ReviewFigures | null>(null)
  const recalculate = useRecalculateReview()
  const mark = useMarkReviewed()
  const reopen = useReopenReview()
  const close = useMonthClose(month)

  const figures = fresh ?? review.figures
  const last = STEP_TITLES.length - 1
  // The same rule markReviewed applies: blockers count unless saved figures are kept.
  const blockers = markBlockers(close.data?.blockers ?? [], {
    reviewed: review.reviewed,
    saved: review.saved,
    recalculate: fresh !== null,
  })
  const blocked = blockers.length > 0
  const markDisabled = mark.isPending || blocked || close.isLoading

  const showBalances = () => {
    setStep(0)
    requestAnimationFrame(() =>
      document.getElementById('review-balances')?.scrollIntoView({ block: 'start' })
    )
  }

  const onRecalculate = () =>
    recalculate.mutate(month, {
      onSuccess: (f) => setFresh(f),
      onError: () => toast.error('Could not recalculate this month'),
    })

  const onMark = () =>
    mark.mutate(
      { month, notes, recalculate: fresh !== null },
      {
        onSuccess: (result) => {
          if (!result.ok) {
            toast.error(`${reviewMonthLabel(month, false)} can't close yet. See Balances.`)
            return
          }
          setFresh(null)
          toast.success(`${reviewMonthLabel(month, false)} marked as reviewed`)
        },
        onError: () => toast.error('Could not save the review'),
      }
    )

  const onReopen = () =>
    reopen.mutate(month, {
      onSuccess: () => {
        setFresh(null)
        toast.success(
          `${reviewMonthLabel(month, false)} reopened. Its balances can be edited again.`
        )
      },
      onError: () => toast.error('Could not reopen this month'),
    })

  const reviewedOn = review.reviewedAt
    ? new Date(review.reviewedAt).toLocaleDateString('en-CA', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : null

  const steps = [
    <BalancesStep
      key="balances"
      month={month}
      close={close.data}
      blockers={blockers}
      isLoading={close.isLoading}
      onRetry={() => void close.refetch()}
    />,
    <TotalsStep key="totals" figures={figures} />,
    <CategoriesStep key="categories" figures={figures} month={month} />,
    <BudgetStep key="budget" figures={figures} />,
    <NetWorthStep key="net-worth" figures={figures} />,
    <GoalsStep key="goals" figures={figures} />,
    <div key="notes" className="flex flex-col gap-4">
      <label htmlFor="review-notes" className="text-sm text-muted">
        What stood out, and what to change next month
      </label>
      <Textarea
        id="review-notes"
        value={notes}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={10_000}
        rows={5}
        className="min-h-32 rounded-control border-line-strong text-base"
      />
      <Button
        type="button"
        onClick={onMark}
        disabled={markDisabled}
        aria-describedby={blocked ? 'review-mark-reason' : undefined}
        className="h-11 self-start rounded-control px-5 text-base"
      >
        <CheckCircle2 aria-hidden="true" />
        {review.reviewed ? 'Save review' : 'Mark as reviewed'}
      </Button>
      {blocked ? (
        <p id="review-mark-reason" className="text-sm text-muted">
          {blockers.length === 1 ? 'One thing blocks' : `${blockers.length} things block`} this
          month’s close.{' '}
          <button
            type="button"
            onClick={showBalances}
            className="-my-2.5 inline-flex min-h-11 items-center font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
          >
            See Balances
          </button>
        </p>
      ) : null}
    </div>,
  ]

  return (
    <div className="flex flex-col gap-4">
      {/* Status */}
      <div className="flex flex-col gap-3 rounded-card border border-line bg-surface px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-lg font-semibold text-text">{reviewMonthLabel(month)}</span>
          {review.reviewed ? (
            <>
              <span className="flex items-center gap-1.5 text-sm text-positive">
                <CheckCircle2 size={16} aria-hidden="true" />
                Reviewed{reviewedOn ? ` on ${reviewedOn}` : ''}
              </span>
              <span className="text-[13px] text-muted">
                Its month-end balances are locked. Reopen to change them.
              </span>
            </>
          ) : (
            <span className="text-sm text-muted">Not reviewed</span>
          )}
          {fresh ? (
            <span className="text-[13px] text-muted">
              Showing figures recalculated just now. Save the review to keep them.
            </span>
          ) : review.saved ? (
            <span className="text-[13px] text-muted">Showing the figures saved at review.</span>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 self-start sm:self-auto">
          {review.reviewed ? (
            <Button
              type="button"
              variant="outline"
              onClick={onReopen}
              disabled={reopen.isPending}
              className="h-11 shrink-0 rounded-control border-line-strong px-4"
            >
              <Unlock aria-hidden="true" />
              Reopen
            </Button>
          ) : null}
          {review.saved && !fresh ? (
            <Button
              type="button"
              variant="outline"
              onClick={onRecalculate}
              disabled={recalculate.isPending}
              className="h-11 shrink-0 self-start rounded-control border-line-strong px-4 sm:self-auto"
            >
              <RefreshCw
                aria-hidden="true"
                className={cn(recalculate.isPending && 'animate-spin')}
              />
              Recalculate
            </Button>
          ) : null}
        </div>
      </div>

      {/* Step dots (phone) */}
      <nav
        aria-label="Review steps"
        className="flex flex-wrap items-center justify-between gap-x-3 lg:hidden"
      >
        <span className="text-sm text-muted">
          Step {step + 1} of {STEP_TITLES.length}
        </span>
        <ol className="flex items-center">
          {STEP_TITLES.map((title, i) => (
            <li key={title}>
              <button
                type="button"
                aria-label={`Step ${i + 1}: ${title}`}
                aria-current={i === step ? 'step' : undefined}
                onClick={() => setStep(i)}
                className="flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'block h-2 rounded-full transition-all',
                    i === step ? 'w-5 bg-accent' : 'w-2 bg-surface-3'
                  )}
                />
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {steps.map((content, i) => (
        <div
          key={STEP_TITLES[i]}
          id={i === 0 ? 'review-balances' : undefined}
          className={cn('scroll-mt-20', i !== step && 'hidden lg:block')}
        >
          <WidgetCard title={STEP_TITLES[i]}>{content}</WidgetCard>
        </div>
      ))}

      {/* Back / Next (phone) */}
      <div className="flex items-center justify-between gap-3 lg:hidden">
        <Button
          type="button"
          variant="ghost"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0}
          className="h-11 rounded-control px-4 text-base"
        >
          <ChevronLeft aria-hidden="true" />
          Back
        </Button>
        {step < last ? (
          <Button
            type="button"
            onClick={() => setStep((s) => Math.min(last, s + 1))}
            className="h-11 rounded-control px-5 text-base"
          >
            Next
            <ChevronRight aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </div>
  )
}
