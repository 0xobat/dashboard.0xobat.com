'use client'

import { PrivateBalance } from '@/components/ui/private-balance'
import { useHideBalances } from '@/hooks/use-hide-balances'
import Link from 'next/link'
import { Target } from 'lucide-react'
import { signedWhole } from '@/components/dashboard/format'
import { ProgressBar, type ProgressTone } from '@/components/ui/progress-bar'
import type { GoalView } from '@/lib/finance/goal-progress'

/** Each goal this line feeds: today's balance against its target, as Goals shows it. */
export function GoalProgressLines({ goals, tone }: { goals: GoalView[]; tone: ProgressTone }) {
  const [hidden] = useHideBalances()
  if (goals.length === 0) return null
  return (
    <ul className="flex flex-col gap-2">
      {goals.map((g) => {
        const target = g.progress?.target ?? null
        const pct = g.progress?.pct ?? null
        return (
          <li key={g.id}>
            <Link
              href="/goals"
              className="flex min-h-11 flex-col justify-center gap-1.5 rounded-control bg-surface-2 px-3 py-2 text-[13px] text-muted hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <span className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Target size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{g.title.trim()} goal</span>
                </span>
                <span className="shrink-0">
                  {g.current === null ? (
                    'No value yet'
                  ) : (
                    <>
                      <span className="text-text">
                        <PrivateBalance>{signedWhole(g.current)}</PrivateBalance>
                      </span>
                      {pct !== null && target !== null
                        ? ` of ${signedWhole(target)}${hidden ? '' : ` · ${pct.toFixed(0)}%`}`
                        : ' saved, no goal amount'}
                    </>
                  )}
                </span>
              </span>
              {pct !== null && target !== null && g.current !== null && !hidden ? (
                <ProgressBar
                  label={`${g.title.trim()} goal progress`}
                  value={Math.max(g.current, 0)}
                  max={target}
                  tone={tone}
                  size="sm"
                />
              ) : null}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
