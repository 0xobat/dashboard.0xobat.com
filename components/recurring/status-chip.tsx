import { Check, Clock } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Paid or Due, in words and an icon so colour is never the only signal. */
export function StatusChip({ paid }: { paid: boolean }) {
  const Icon = paid ? Check : Clock
  return (
    <span
      className={cn(
        'inline-flex h-7 shrink-0 items-center gap-1 rounded-chip px-2.5 text-xs font-medium',
        paid ? 'bg-positive-soft text-positive' : 'bg-surface-3 text-muted'
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {paid ? 'Paid' : 'Due'}
    </span>
  )
}
