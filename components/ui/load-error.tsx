import { AlertCircle } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'

export function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button
      type="button"
      onClick={onRetry}
      className="inline-flex min-h-11 items-center font-medium text-accent hover:text-accent-hover"
    >
      Try again
    </button>
  )
}

/**
 * Shown in place of a list, card or page whose data did not load, so a failure
 * never reads as zero or as nothing there.
 */
export function LoadError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div role="status">
      <EmptyState
        icon={AlertCircle}
        title={title}
        description="Check your connection and try again."
        action={<RetryButton onRetry={onRetry} />}
      />
    </div>
  )
}
