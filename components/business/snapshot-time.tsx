import { useTimeZone } from '@/hooks/use-profile'
import { AlertTriangle, Clock } from 'lucide-react'
import { snapshotAgeText } from '@/lib/finance/business'
import { cn } from '@/lib/utils'

export const VENN_URL = 'https://app.venn.ca'

/** "Nov 20, 7:00 a.m." in the user's time zone. */
export function formatSnapshotTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString('en-CA', {
    timeZone,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/**
 * When the snapshot was taken, always visible (spec §4: stale data must be
 * obvious). Over 24 hours it turns into a warning with an icon, so colour is
 * never the only signal.
 */
export function SnapshotTime({
  takenAt,
  ageHours,
  stale,
  className,
}: {
  takenAt: string
  ageHours: number
  stale: boolean
  className?: string
}) {
  const timeZone = useTimeZone()
  const Icon = stale ? AlertTriangle : Clock
  return (
    <p
      className={cn(
        'inline-flex items-center gap-1.5 text-[13px]',
        stale ? 'text-negative' : 'text-muted',
        className
      )}
    >
      <Icon size={14} aria-hidden="true" className="shrink-0" />
      <span>
        {stale ? 'Out of date: ' : 'Snapshot '}
        {formatSnapshotTime(takenAt, timeZone)} · {snapshotAgeText(ageHours)}
      </span>
    </p>
  )
}
