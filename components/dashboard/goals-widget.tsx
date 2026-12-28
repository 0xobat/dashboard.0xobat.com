'use client'

import { BALANCE_MASK, PrivateBalance } from '@/components/ui/private-balance'
import { useHideBalances } from '@/hooks/use-hide-balances'
import { WidgetCard } from '@/components/ui/widget-card'
import { ProgressBar, type ProgressTone } from '@/components/ui/progress-bar'
import { useGoals } from '@/hooks/use-goals'
import type { GoalView } from '@/lib/finance/goal-progress'
import { formatWhole } from './format'
import { WidgetEmpty, WidgetError, WidgetLoading } from './widget-states'

const TONES: ProgressTone[] = ['blue', 'violet', 'accent', 'positive']

const STATUS_LABEL: Record<string, string> = {
  COMPLETED: 'reached',
  MISSED: 'past target date',
}

const signedWhole = (n: number) => `${n < 0 ? '−' : ''}${formatWhole(n)}`

/** "62% of $200,000", the current value alone, or a placeholder line. */
function topLineValue(g: GoalView, hidden: boolean): string {
  const p = g.progress
  const period =
    g.kind === 'REVENUE' ? (g.revenue?.period === 'month' ? ' this month' : ' this year') : ''
  if (!p) {
    if (g.kind !== 'REVENUE') return 'No balances yet'
    return g.revenue?.takenAt ? `No snapshot${period} yet` : 'No business snapshot yet'
  }
  // A percentage of a visible target gives a balance away; revenue is not a balance.
  const mask = hidden && g.kind !== 'REVENUE'
  if (p.pct !== null && p.target !== null)
    return `${mask ? BALANCE_MASK : `${Math.round(p.pct)}%`} of ${formatWhole(p.target)}${period}`
  return `${mask ? BALANCE_MASK : signedWhole(p.current)}${period}`
}

function paceText(g: GoalView): string | null {
  if (!g.pace || g.pace.perMonth <= 0) return null
  return `${formatWhole(g.pace.perMonth)} a month needed`
}

/**
 * Home goals: top-line goals (net worth, business revenue) as one line each,
 * then one bar per savings goal, highest priority first.
 */
export function GoalsWidget() {
  const [hidden] = useHideBalances()
  const { data, isLoading, refetch } = useGoals()
  const goals = data ?? []
  const topLine = goals.filter((g) => g.kind === 'NET_WORTH' || g.kind === 'REVENUE')
  const savings = goals.filter((g) => g.kind === 'SAVINGS')

  let body: React.ReactNode
  if (isLoading) {
    body = <WidgetLoading height="h-28" />
  } else if (!data) {
    body = <WidgetError message="Could not load your goals." onRetry={() => void refetch()} />
  } else if (topLine.length === 0 && savings.length === 0) {
    body = (
      <WidgetEmpty
        message="No savings, net worth or revenue goals yet."
        actionLabel="Add a goal"
        actionHref="/goals"
      />
    )
  } else {
    body = (
      <ul className="divide-y divide-line">
        {topLine.map((g) => (
          <li key={g.id} className="flex items-baseline justify-between gap-3 px-5 py-3.5">
            <span className="min-w-0 truncate text-[15px]">{g.title}</span>
            <span className="shrink-0 text-right text-[13px] text-muted tabular-nums">
              {topLineValue(g, hidden)}
            </span>
          </li>
        ))}
        {savings.map((g, i) => {
          const p = g.progress
          const answerable = p !== null && p.target !== null && p.target > 0 && p.pct !== null
          const status = p ? (STATUS_LABEL[p.status] ?? null) : null
          // The pace needed is the gap to the target: it goes with the balance.
          const pace = status || hidden ? null : paceText(g)
          return (
            <li key={g.id} className="flex flex-col gap-2 px-5 py-4">
              <div className="flex justify-between gap-3 text-[15px]">
                <span className="min-w-0 truncate">{g.title}</span>
                {answerable && !hidden ? (
                  <span className="shrink-0 text-muted tabular-nums">{Math.round(p.pct!)}%</span>
                ) : null}
              </div>
              {answerable && !hidden ? (
                <ProgressBar
                  label={`${g.title} progress`}
                  value={Math.max(p.current, 0)}
                  max={p.target!}
                  tone={TONES[i % TONES.length]}
                />
              ) : null}
              <span className="text-[13px] text-muted tabular-nums">
                {!p ? (
                  'No balances yet'
                ) : (
                  <>
                    <PrivateBalance>{signedWhole(p.current)}</PrivateBalance>
                    {answerable ? ` of ${formatWhole(p.target!)}` : ' · no target set'}
                  </>
                )}
                {status ? ` · ${status}` : pace ? ` · ${pace}` : ''}
              </span>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <WidgetCard title="Goals" subtitle="All goals" href="/goals" flush>
      {body}
    </WidgetCard>
  )
}
