import * as React from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface EmptyStateProps {
  icon?: LucideIcon
  title: string
  description?: string
  /** One next action (a link or button). */
  action?: React.ReactNode
  className?: string
  /**
   * Kept for compatibility with older call sites; both variants now render the
   * same plain, sentence-case empty state.
   */
  variant?: 'tactical' | 'card'
}

/**
 * EmptyState: shown when a list or card has no data. Always give it one next
 * action so the screen never dead-ends.
 *
 * @example
 * <EmptyState
 *   icon={Target}
 *   title="No goals yet"
 *   description="Set a savings target to track your progress."
 *   action={<Link href="/goals?new=1">Add a goal</Link>}
 * />
 */
export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-1 px-4 py-10 text-center',
        className
      )}
    >
      {Icon ? (
        <span
          aria-hidden="true"
          className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-surface-3 text-muted"
        >
          <Icon size={20} strokeWidth={1.75} />
        </span>
      ) : null}
      <p className="text-base font-medium text-text">{title}</p>
      {description ? <p className="max-w-sm text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}
