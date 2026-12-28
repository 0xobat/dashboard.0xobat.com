'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import type { GoalKind } from '@prisma/client'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RetryButton } from '@/components/ui/load-error'
import { Segmented } from '@/components/ui/segmented'
import { useAccounts } from '@/hooks/use-accounts'
import { useBudgetMonth } from '@/hooks/use-budget'
import { useArchiveGoal, useCreateGoal, useUpdateGoal } from '@/hooks/use-goals'
import { useBusinessEnabled, useTimeZone } from '@/hooks/use-profile'
import { linkableLines } from '@/lib/finance/goal-contribution'
import { dayInZone } from '@/lib/finance/weekly-allowance'
import { paceDay, paceNeeded } from '@/lib/finance/goal-kinds'
import {
  goalFormPreviewCurrent,
  validateGoalInput,
  type GoalFormInput,
  type GoalView,
} from '@/lib/finance/goal-progress'
import { formatAmount } from '@/components/ui/amount'
import { loadFailed } from '@/lib/query-state'
import { errorText } from '@/lib/error-text'
import { cn } from '@/lib/utils'

const EMPTY: GoalFormInput = {
  title: '',
  kind: 'SAVINGS',
  targetValue: null,
  targetDate: null,
  accountIds: [],
  categoryId: null,
}

const KIND_OPTIONS: { value: GoalKind; label: string }[] = [
  { value: 'SAVINGS', label: 'Savings' },
  { value: 'NET_WORTH', label: 'Net worth' },
  { value: 'REVENUE', label: 'Revenue' },
  { value: 'CUSTOM', label: 'Custom' },
]

/**
 * The kinds the form offers. Revenue reads Venn snapshots, so it is offered
 * only while the Business module is on, or for a goal that is already one.
 */
export function goalKindOptions(
  businessEnabled: boolean,
  savedKind: GoalKind | null
): { value: GoalKind; label: string }[] {
  return KIND_OPTIONS.filter(
    (o) => o.value !== 'REVENUE' || businessEnabled || savedKind === 'REVENUE'
  )
}

const KIND_HINT: Record<GoalKind, string> = {
  SAVINGS: 'Progress is the sum of the accounts you pick.',
  NET_WORTH: 'Progress is your net worth today, from your account balances.',
  REVENUE: 'Progress is business revenue from the daily Venn snapshot.',
  CUSTOM: 'You update the value by hand.',
}

export function GoalFormModal({
  open,
  goal,
  onClose,
}: {
  open: boolean
  goal: GoalView | null
  onClose: () => void
}) {
  const accountsQuery = useAccounts()
  const accounts = accountsQuery.data
  const timeZone = useTimeZone()
  const { data: budget } = useBudgetMonth(open ? dayInZone(new Date(), timeZone).slice(0, 7) : '')
  const create = useCreateGoal()
  const update = useUpdateGoal()
  const archive = useArchiveGoal()
  const businessEnabled = useBusinessEnabled()
  const [form, setForm] = useState<GoalFormInput>(EMPTY)
  const [error, setError] = useState<string | null>(null)

  // Reset whenever the target changes, so reopening on a different goal never
  // shows the previous one's values.
  useEffect(() => {
    if (!open) return
    setError(null)
    setForm(
      goal
        ? {
            title: goal.title,
            kind: goal.kind,
            targetValue: goal.targetValue,
            targetDate: goal.targetDate ? goal.targetDate.slice(0, 10) : null,
            accountIds: goal.accountIds,
            revenuePeriod: goal.revenue?.period ?? 'year',
            categoryId: goal.contribution?.categoryId ?? null,
          }
        : EMPTY
    )
  }, [open, goal])

  const set = <K extends keyof GoalFormInput>(key: K, value: GoalFormInput[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const toggleAccount = (id: string) =>
    setForm((prev) => ({
      ...prev,
      accountIds: prev.accountIds.includes(id)
        ? prev.accountIds.filter((a) => a !== id)
        : [...prev.accountIds, id],
    }))

  const submit = async () => {
    const problem = validateGoalInput(form)
    if (problem) return setError(problem)
    try {
      if (goal) await update.mutateAsync([goal.id, form])
      else await create.mutateAsync([form])
      onClose()
    } catch (e) {
      setError(errorText(e, 'Could not save goal'))
    }
  }

  const pending = create.isPending || update.isPending || archive.isPending

  const lineGroups = budget ? linkableLines(budget) : []
  // Keep the saved link selectable while the list loads, or if its line has left the Budget screen.
  const saved = goal?.contribution ?? null
  const savedListed = lineGroups.some((g) => g.lines.some((l) => l.id === saved?.categoryId))

  // Pace preview: the saved goal's value for the selected kind and revenue period.
  const current = goalFormPreviewCurrent(goal, form)
  const pace =
    current !== null && form.targetValue && form.targetValue > 0 && form.targetDate
      ? paceNeeded({
          target: form.targetValue,
          current,
          targetDate: new Date(`${form.targetDate}T00:00:00Z`),
          today: paceDay(new Date(), timeZone),
        })
      : null

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto rounded-card border-line bg-surface p-5 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold text-text">
            {goal ? 'Edit goal' : 'New goal'}
          </DialogTitle>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <Field label="Kind">
            <Segmented<GoalKind>
              options={goalKindOptions(businessEnabled, goal?.kind ?? null)}
              value={form.kind}
              onChange={(v) => set('kind', v)}
            />
            <p className="text-sm text-muted">{KIND_HINT[form.kind]}</p>
          </Field>

          {form.kind === 'REVENUE' ? (
            <Field label="Target is">
              <Segmented<'year' | 'month'>
                options={[
                  { value: 'year', label: 'Per year' },
                  { value: 'month', label: 'Per month' },
                ]}
                value={form.revenuePeriod ?? 'year'}
                onChange={(v) => set('revenuePeriod', v)}
              />
              <p className="text-sm text-muted">
                {form.revenuePeriod === 'month'
                  ? 'Compared with revenue this month; starts again each month.'
                  : 'Compared with revenue this year to date.'}
              </p>
            </Field>
          ) : null}

          <Field label="Name" htmlFor="goal-title">
            <Input
              id="goal-title"
              className={INPUT}
              placeholder="Emergency fund"
              value={form.title}
              onChange={(e) => set('title', e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Target (CAD)" hint="Optional" htmlFor="goal-target">
              <Input
                id="goal-target"
                className={INPUT}
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={form.targetValue ?? ''}
                onChange={(e) =>
                  set('targetValue', e.target.value === '' ? null : Number(e.target.value))
                }
              />
            </Field>
            <Field label="Target date" hint="Optional" htmlFor="goal-date">
              <Input
                id="goal-date"
                className={INPUT}
                type="date"
                value={form.targetDate ?? ''}
                onChange={(e) => set('targetDate', e.target.value || null)}
              />
            </Field>
          </div>

          {pace && pace.perMonth > 0 ? (
            <p className="text-sm text-muted">
              Needs {formatAmount(pace.perMonth)} a month to reach it on time.
            </p>
          ) : null}

          {form.kind === 'SAVINGS' && (
            <fieldset>
              <legend className="mb-1.5 block text-sm font-medium text-muted">
                Linked accounts
              </legend>
              {(accounts ?? []).length > 0 ? (
                <div className="max-h-52 overflow-y-auto rounded-control border border-line-strong">
                  {(accounts ?? []).map((a) => (
                    <label
                      key={a.id}
                      className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-line px-3 text-[15px] text-text last:border-b-0 hover:bg-surface-2"
                    >
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-accent"
                        checked={form.accountIds.includes(a.id)}
                        onChange={() => toggleAccount(a.id)}
                      />
                      <span className="min-w-0 truncate">{a.name}</span>
                    </label>
                  ))}
                </div>
              ) : loadFailed(accountsQuery) ? (
                <div className="flex flex-col items-start text-sm text-muted">
                  Could not load your accounts.
                  <RetryButton onRetry={() => void accountsQuery.refetch()} />
                </div>
              ) : (
                <p className="text-sm text-muted">
                  No accounts yet. Connect a bank or import a CSV in{' '}
                  <Link href="/settings" className="text-accent hover:text-accent-hover">
                    Settings
                  </Link>
                  , or{' '}
                  <Link href="/settings/accounts" className="text-accent hover:text-accent-hover">
                    add an account by hand
                  </Link>
                  .
                </p>
              )}
            </fieldset>
          )}

          <Field label="Budget line" hint="Optional" htmlFor="goal-category">
            <select
              id="goal-category"
              className={cn(
                INPUT,
                'w-full border px-3 focus-visible:ring-2 focus-visible:outline-none'
              )}
              value={form.categoryId ?? ''}
              onChange={(e) => set('categoryId', e.target.value || null)}
            >
              <option value="">None</option>
              {saved && !savedListed ? (
                <option value={saved.categoryId}>{saved.categoryName}</option>
              ) : null}
              {lineGroups.map((g) => (
                <optgroup key={g.key} label={g.label}>
                  {g.lines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="text-sm text-muted">
              Shows what this line puts in each month, and this goal&apos;s progress on Budget.
            </p>
          </Field>

          {error && (
            <p role="alert" className="text-sm text-negative">
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            {goal?.isActive ? (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await archive.mutateAsync([goal.id])
                    onClose()
                  } catch (e) {
                    setError(errorText(e, 'Could not archive goal'))
                  }
                }}
                disabled={pending}
                className="inline-flex min-h-11 items-center justify-center rounded-control px-3 text-sm font-medium text-negative transition-colors hover:bg-negative-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
              >
                Archive goal
              </button>
            ) : (
              <span className="hidden sm:block" />
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={pending}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-control border border-line-strong px-4 text-sm font-medium text-text transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 sm:flex-none"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={pending}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-control bg-accent px-5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 sm:flex-none"
              >
                {pending ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export const INPUT =
  'h-11 rounded-control border-line-strong bg-bg text-base text-text placeholder:text-faint focus-visible:ring-accent focus-visible:ring-offset-surface'

export function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string
  hint?: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium text-muted">
        {label}
        {hint ? <span className="font-normal text-faint"> · {hint}</span> : null}
      </label>
      {children}
    </div>
  )
}
