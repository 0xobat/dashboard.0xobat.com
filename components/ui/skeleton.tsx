import { cn } from '@/lib/utils'

/**
 * Placeholder block shown while data loads. Uses the `surface-3` token so it
 * sits quietly on cards.
 */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('animate-pulse rounded-control bg-surface-3', className)}
      aria-hidden="true"
      {...props}
    />
  )
}
