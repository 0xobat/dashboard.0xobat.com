'use client'

import { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useDeleteGoal } from '@/hooks/use-goals'
import { errorText } from '@/lib/error-text'
import type { GoalView } from '@/lib/finance/goal-progress'

/** Confirms deleting an archived goal; its history goes with it. */
export function GoalDeleteDialog({
  goal,
  onClose,
}: {
  goal: GoalView | null
  onClose: () => void
}) {
  const remove = useDeleteGoal()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (goal) setError(null)
  }, [goal])

  const confirm = async () => {
    if (!goal) return
    try {
      await remove.mutateAsync([goal.id])
      onClose()
    } catch (e) {
      setError(errorText(e, 'Could not delete the goal'))
    }
  }

  return (
    <Dialog open={goal !== null} onOpenChange={(v) => !v && !remove.isPending && onClose()}>
      <DialogContent className="max-w-sm rounded-card border-line bg-surface p-5 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold text-text">
            Delete this goal? This cannot be undone.
          </DialogTitle>
          <DialogDescription className="truncate text-sm text-muted">
            {goal?.title}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        )}

        <DialogFooter className="gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={remove.isPending}
            className="inline-flex min-h-11 items-center justify-center rounded-control border border-line-strong px-4 text-sm font-medium text-text transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={remove.isPending}
            className="inline-flex min-h-11 items-center justify-center rounded-control bg-negative px-5 text-sm font-semibold text-bg transition-colors hover:bg-negative/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            {remove.isPending ? 'Deleting…' : 'Delete'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
