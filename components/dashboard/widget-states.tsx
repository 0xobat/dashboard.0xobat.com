import Link from 'next/link'
import { RetryButton } from '@/components/ui/load-error'

/** Placeholder block shown while a widget's query is loading. */
export function WidgetLoading({ height = 'h-24' }: { height?: string }) {
  return (
    <div className="px-5 py-4" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading</span>
      <div className={`${height} w-full rounded-control bg-surface-2`} aria-hidden="true" />
    </div>
  )
}

/** One-line error for a widget whose data did not load. */
export function WidgetError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="status" className="flex flex-col items-start gap-2 px-5 py-4 text-[15px]">
      <p className="text-muted">{message}</p>
      <RetryButton onRetry={onRetry} />
    </div>
  )
}

/** One-line empty state with a single next action. */
export function WidgetEmpty({
  message,
  actionLabel,
  actionHref,
}: {
  message: string
  actionLabel?: string
  actionHref?: string
}) {
  return (
    <div className="flex flex-col items-start gap-2 px-5 py-4 text-[15px]">
      <p className="text-muted">{message}</p>
      {actionLabel && actionHref ? (
        <Link
          href={actionHref}
          className="inline-flex min-h-11 items-center font-medium text-accent hover:text-accent-hover"
        >
          {actionLabel}
        </Link>
      ) : null}
    </div>
  )
}
