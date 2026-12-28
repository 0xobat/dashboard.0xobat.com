import { cn } from '@/lib/utils'

export type ProgressTone = 'neutral' | 'positive' | 'accent' | 'blue' | 'violet' | 'negative'

export interface ProgressBarProps {
  /** What the bar measures, for screen readers. */
  label: string
  value: number
  max: number
  tone?: ProgressTone
  /** Expected position (0–1), drawn as a 3px tick. */
  paceMarker?: number
  size?: 'sm' | 'md'
  /**
   * Draw the bar in `negative` once value passes max, for limits such as a
   * budget. Off by default: passing a goal's target is good news, not a warning.
   */
  overLimit?: boolean
}

const FILL: Record<ProgressTone, string> = {
  neutral: 'bg-faint',
  positive: 'bg-positive',
  accent: 'bg-accent',
  blue: 'bg-blue',
  violet: 'bg-violet',
  negative: 'bg-negative',
}

function finite(n: number): number {
  return Number.isFinite(n) ? n : 0
}

/** Fill width (0–100) and whether to warn. Pure, pinned by tests/unit/progress-bar.spec.ts. */
export function progressFill(
  value: number,
  max: number,
  overLimit = false
): { pct: number; warn: boolean } {
  const v = finite(value)
  const m = finite(max)
  const over = m > 0 ? v > m : v > 0
  const pct = m > 0 ? Math.min(100, Math.max(0, (v / m) * 100)) : over ? 100 : 0
  return { pct, warn: overLimit && over }
}

export function ProgressBar({
  label,
  value,
  max,
  tone = 'accent',
  paceMarker,
  size = 'md',
  overLimit = false,
}: ProgressBarProps) {
  const v = finite(value)
  const m = finite(max)
  const { pct, warn } = progressFill(v, m, overLimit)
  const pace =
    paceMarker != null && Number.isFinite(paceMarker)
      ? Math.min(1, Math.max(0, paceMarker)) * 100
      : null
  const height = size === 'sm' ? 'h-1.5' : 'h-2'

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={m}
      className={cn('relative w-full rounded-chip bg-surface-3', height)}
    >
      <div
        className={cn('rounded-chip', height, warn ? 'bg-negative' : FILL[tone])}
        style={{ width: `${pct}%` }}
      />
      {pace != null ? (
        <span
          aria-hidden="true"
          className="absolute -top-1 -bottom-1 w-[3px] -translate-x-1/2 rounded-chip bg-text"
          style={{ left: `${pace}%` }}
        />
      ) : null}
    </div>
  )
}
