'use client'

import { PrivateBalance } from '@/components/ui/private-balance'
import { useHideBalances } from '@/hooks/use-hide-balances'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Briefcase,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import Link from 'next/link'
import { monthName } from '@/components/dashboard/format'
import { cn } from '@/lib/utils'
import { WidgetCard } from '@/components/ui/widget-card'
import { ProgressBar } from '@/components/ui/progress-bar'
import { Amount } from '@/components/ui/amount'
import { EmptyState } from '@/components/ui/empty-state'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { GoalContribution, GoalView } from '@/lib/finance/goal-progress'
import { snapshotAgeText, type RevenueGoalDetail } from '@/lib/finance/business'
import { KIND_LABEL, goalStatus, goalTone, paceLine } from './goal-status'

const STATUS_CLASS = {
  positive: 'text-positive',
  negative: 'text-negative',
  muted: 'text-muted',
  accent: 'text-accent',
} as const

const MENU_ITEM = 'min-h-11 focus:bg-surface-3 focus:text-text'

export interface GoalCardActions {
  onEdit: (goal: GoalView) => void
  onUpdateValue: (goal: GoalView) => void
  onMove: (goal: GoalView, direction: 'up' | 'down') => void
  onArchive: (goal: GoalView) => void
  onRestore: (goal: GoalView) => void
  /** Archived goals only; the caller confirms first. */
  onDelete: (goal: GoalView) => void
}

function subtitleFor(goal: GoalView): string {
  switch (goal.kind) {
    case 'SAVINGS':
      return goal.accountNames.length > 0 ? goal.accountNames.join(', ') : 'No accounts linked'
    case 'NET_WORTH':
      return 'Net worth, all accounts'
    case 'REVENUE':
      return goal.revenue?.period === 'month'
        ? 'Business revenue, each month'
        : 'Business revenue, year to date'
    case 'CUSTOM':
      return goal.latestManualAt
        ? `Custom · updated ${new Date(goal.latestManualAt).toLocaleDateString('en-CA', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC',
          })}`
        : 'Custom · updated by hand'
  }
}

export function GoalCard({
  goal,
  index,
  isFirst,
  isLast,
  actions,
}: {
  goal: GoalView
  /** Position in the list; picks the goal's colour. */
  index: number
  isFirst: boolean
  isLast: boolean
  actions: GoalCardActions
}) {
  const { progress } = goal
  const due = goal.targetDate ? new Date(goal.targetDate) : null
  const status = goalStatus(goal)
  // With balances hidden, a percentage, bar or pace beside a visible target
  // would give the balance away. Revenue is not a balance.
  const [hideBalances] = useHideBalances()
  const masked = hideBalances && goal.kind !== 'REVENUE'
  const pace = masked ? null : paceLine(goal)

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Actions for ${goal.title}`}
        className="-mr-2 -mt-1 inline-flex size-11 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <MoreHorizontal className="size-5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {goal.isActive ? (
          <>
            <DropdownMenuItem onSelect={() => actions.onEdit(goal)} className={MENU_ITEM}>
              <Pencil /> Edit
            </DropdownMenuItem>
            {goal.kind === 'CUSTOM' ? (
              <DropdownMenuItem onSelect={() => actions.onUpdateValue(goal)} className={MENU_ITEM}>
                <RefreshCw /> Update value
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              disabled={isFirst}
              onSelect={() => actions.onMove(goal, 'up')}
              className={MENU_ITEM}
            >
              <ArrowUp /> Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={isLast}
              onSelect={() => actions.onMove(goal, 'down')}
              className={MENU_ITEM}
            >
              <ArrowDown /> Move down
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.onArchive(goal)} className={MENU_ITEM}>
              <Archive /> Archive
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem onSelect={() => actions.onRestore(goal)} className={MENU_ITEM}>
              <ArchiveRestore /> Restore
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => actions.onDelete(goal)}
              className={cn(MENU_ITEM, 'text-negative focus:text-negative')}
            >
              <Trash2 /> Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <WidgetCard
      title={<span className="block truncate">{goal.title}</span>}
      subtitle={<span className="block truncate">{subtitleFor(goal)}</span>}
      action={menu}
    >
      {goal.kind === 'REVENUE' && !progress ? (
        <EmptyState
          icon={Briefcase}
          className="py-4"
          title={
            goal.revenue?.takenAt
              ? `No snapshot ${goal.revenue.period === 'month' ? 'this month' : 'this year'} yet`
              : 'No business snapshot yet'
          }
          description={
            goal.targetValue !== null
              ? 'Progress comes from the daily Venn snapshot.'
              : 'Set a target now; progress comes from the daily Venn snapshot.'
          }
          action={
            goal.targetValue !== null ? (
              <span className="text-sm text-muted">
                Target <Amount value={goal.targetValue} />
              </span>
            ) : undefined
          }
        />
      ) : !progress ? (
        <EmptyState
          className="py-4"
          title={goal.kind === 'CUSTOM' ? 'No value entered yet' : 'No balances yet'}
          description={
            goal.kind === 'CUSTOM'
              ? undefined
              : 'Progress appears once your accounts have balances.'
          }
          action={
            goal.kind === 'CUSTOM' && goal.isActive ? (
              <button
                type="button"
                onClick={() => actions.onUpdateValue(goal)}
                className="inline-flex min-h-11 items-center gap-2 rounded-control bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                Update value
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 text-[15px] text-muted">
              <PrivateBalance>
                <Amount value={progress.current} className="text-2xl font-semibold text-text" />
              </PrivateBalance>
              {progress.target !== null && progress.target > 0 ? (
                <>
                  {' '}
                  of <Amount value={progress.target} />
                </>
              ) : null}
            </p>
            {progress.pct !== null && !masked ? (
              <span className="shrink-0 text-sm text-muted tabular-nums">
                {progress.pct.toFixed(0)}%
              </span>
            ) : null}
          </div>

          {progress.pct !== null && progress.target !== null && !masked ? (
            <ProgressBar
              label={`${goal.title} progress`}
              value={Math.max(progress.current, 0)}
              max={progress.target}
              tone={goalTone(index)}
            />
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
            <span className={cn('font-medium', STATUS_CLASS[status.tone])}>{status.label}</span>
            <span className="text-muted">
              {progress.remaining !== null && progress.remaining > 0 ? (
                <>
                  <PrivateBalance>
                    <Amount value={progress.remaining} />
                  </PrivateBalance>{' '}
                  to go
                </>
              ) : null}
              {progress.remaining !== null && progress.remaining > 0 && due ? ' · ' : null}
              {due ? (
                <span className={cn(progress.isOverdue && 'text-negative')}>
                  {progress.isOverdue ? 'Was due ' : 'Due '}
                  {due.toLocaleDateString('en-CA', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                    timeZone: 'UTC',
                  })}
                </span>
              ) : null}
            </span>
          </div>

          {pace ? <p className="text-sm text-muted">{pace}</p> : null}
          {goal.revenue ? <RevenueLine revenue={goal.revenue} /> : null}
        </div>
      )}
      {goal.contribution ? <ContributionLine contribution={goal.contribution} /> : null}
      <span className="sr-only">{KIND_LABEL[goal.kind]} goal</span>
    </WidgetCard>
  )
}

/** What the linked budget line puts in: its monthly target and what has moved this month. */
function ContributionLine({ contribution }: { contribution: GoalContribution }) {
  const { categoryName, month, planned, actual } = contribution
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 border-t border-line pt-1 text-sm">
      <Link
        href="/budget"
        className="inline-flex min-h-11 min-w-0 items-center text-text hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
      >
        {planned !== null ? (
          <span className="truncate">
            <Amount value={planned} /> a month from {categoryName}
          </span>
        ) : (
          <span className="truncate">From {categoryName}, no monthly target</span>
        )}
      </Link>
      {actual !== null ? (
        <span className="text-muted">
          <Amount value={actual} /> so far in {monthName(month)}
        </span>
      ) : null}
    </div>
  )
}

/** A revenue goal's month and year-to-date figures and the snapshot's age. */
function RevenueLine({ revenue }: { revenue: RevenueGoalDetail }) {
  const age = revenue.ageHours === null ? null : snapshotAgeText(revenue.ageHours)
  return (
    <p className={cn('text-sm', revenue.stale ? 'text-negative' : 'text-muted')}>
      {revenue.thisMonth !== null ? (
        <>
          <Amount value={revenue.thisMonth} /> this month
        </>
      ) : null}
      {revenue.thisMonth !== null && revenue.yearToDate !== null ? ' · ' : null}
      {revenue.yearToDate !== null ? (
        <>
          <Amount value={revenue.yearToDate} /> year to date
        </>
      ) : null}
      {age ? ` · snapshot ${age}${revenue.stale ? ', out of date' : ''}` : null}
    </p>
  )
}
