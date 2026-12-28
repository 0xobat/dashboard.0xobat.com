import type { GoalKind } from '@prisma/client'
import type { ProgressTone } from '@/components/ui/progress-bar'
import type { GoalView } from '@/lib/finance/goal-progress'

/** Goal colours cycle in list order so neighbouring goals never share one. */
const TONES: ProgressTone[] = ['accent', 'blue', 'violet', 'positive']

export function goalTone(index: number): ProgressTone {
  return TONES[index % TONES.length]!
}

export const KIND_LABEL: Record<GoalKind, string> = {
  SAVINGS: 'Savings',
  NET_WORTH: 'Net worth',
  REVENUE: 'Business revenue',
  CUSTOM: 'Custom',
}

export interface GoalStatusView {
  label: string
  tone: 'positive' | 'negative' | 'muted' | 'accent'
}

/** Status in words. Colour is never the only signal: the label carries it. */
export function goalStatus(goal: GoalView): GoalStatusView {
  const { progress } = goal
  if (!progress) return { label: 'No value yet', tone: 'muted' }
  switch (progress.status) {
    case 'COMPLETED':
      return { label: 'Reached', tone: 'positive' }
    case 'ABANDONED':
      return { label: 'Abandoned', tone: 'muted' }
    case 'MISSED':
      return { label: 'Past target date', tone: 'negative' }
    case 'NOT_STARTED':
      return progress.pct === null
        ? { label: 'No target set', tone: 'muted' }
        : { label: 'Not started', tone: 'muted' }
    default:
      return { label: 'In progress', tone: 'accent' }
  }
}

const money = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  maximumFractionDigits: 0,
})

/** "$420 a month to reach it by Dec 2027", or null when there is nothing to pace. */
export function paceLine(goal: GoalView): string | null {
  if (!goal.pace || !goal.targetDate) return null
  if (goal.pace.perMonth <= 0) return null
  const due = new Date(goal.targetDate).toLocaleDateString('en-CA', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return `${money.format(goal.pace.perMonth)} a month to reach it by ${due}`
}
