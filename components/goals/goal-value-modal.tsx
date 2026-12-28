'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useRecordGoalValue } from '@/hooks/use-goals'
import { useTimeZone } from '@/hooks/use-profile'
import type { GoalView } from '@/lib/finance/goal-progress'
import { errorText } from '@/lib/error-text'
import { dayInZone } from '@/lib/finance/weekly-allowance'
import { Field, INPUT } from './goal-form-modal'

/** "Update value" for a custom goal: writes one GoalProgress entry. */
export function GoalValueModal({ goal, onClose }: { goal: GoalView | null; onClose: () => void }) {
  const record = useRecordGoalValue()
  const timeZone = useTimeZone()
  const [value, setValue] = useState('')
  // Null follows today in the user's time zone, which arrives with the profile.
  const [picked, setDate] = useState<string | null>(null)
  const date = picked ?? dayInZone(new Date(), timeZone)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!goal) return
    setError(null)
    setValue(goal.current === null ? '' : String(goal.current))
    setDate(null)
  }, [goal])

  const submit = async () => {
    if (!goal) return
    const n = Number(value)
    if (value.trim() === '' || !Number.isFinite(n)) return setError('Enter a number')
    if (!date) return setError('Pick a date')
    try {
      await record.mutateAsync([goal.id, n, date])
      onClose()
    } catch (e) {
      setError(errorText(e, 'Could not save the value'))
    }
  }

  return (
    <Dialog open={goal !== null} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-sm rounded-card border-line bg-surface p-5 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold text-text">Update value</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <p className="truncate text-[15px] text-muted">{goal?.title}</p>
          <Field label="Value (CAD)" htmlFor="goal-value">
            <Input
              id="goal-value"
              className={INPUT}
              type="number"
              inputMode="decimal"
              step="any"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <Field label="As of" htmlFor="goal-value-date">
            <Input
              id="goal-value-date"
              className={INPUT}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-negative">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={record.isPending}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-control border border-line-strong px-4 text-sm font-medium text-text transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={record.isPending}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-control bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
            >
              {record.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
