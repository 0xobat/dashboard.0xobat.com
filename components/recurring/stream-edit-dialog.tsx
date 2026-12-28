'use client'

import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { useCategories } from '@/hooks/use-categories'
import { useCreateStream, useIgnoreStream, useUpdateStream } from '@/hooks/use-recurring'
import { errorText } from '@/lib/error-text'
import type { RecurringItem } from '@/actions/finance/recurring'

const INPUT =
  'h-11 rounded-control border-line-strong bg-bg text-base text-text placeholder:text-faint focus-visible:ring-accent focus-visible:ring-offset-surface'

const SELECT =
  'h-11 w-full rounded-control border border-line-strong bg-bg px-3 text-base text-text focus-visible:outline-2 focus-visible:outline-accent'

type Kind = 'expense' | 'income'

const KINDS = [
  { value: 'expense' as const, label: 'Bill' },
  { value: 'income' as const, label: 'Income' },
]

interface Form {
  kind: Kind
  name: string
  /** Shown positive; the stream's sign is kept on save. */
  amount: string
  categoryId: string
  day: string
}

const EMPTY: Form = { kind: 'expense', name: '', amount: '', categoryId: '', day: '' }

const toForm = (s: RecurringItem): Form => ({
  kind: s.amount > 0 ? 'income' : 'expense',
  name: s.name,
  amount: String(Math.abs(s.amount)),
  categoryId: s.categoryId ?? '',
  day: s.dayOfMonth ? String(s.dayOfMonth) : '',
})

/** Edits a stream, or with `adding` and no stream, adds a bill or income by hand. */
export function StreamEditDialog({
  stream,
  adding = false,
  onClose,
}: {
  stream: RecurringItem | null
  adding?: boolean
  onClose: () => void
}) {
  const [form, setForm] = useState<Form>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const update = useUpdateStream()
  const create = useCreateStream()
  const ignore = useIgnoreStream()
  const { data: grouped } = useCategories()
  const creating = adding && !stream
  const open = stream !== null || adding

  useEffect(() => {
    if (stream) setForm(toForm(stream))
    else if (adding) setForm(EMPTY)
    setError(null)
  }, [stream, adding])

  const categories = useMemo(
    () =>
      grouped
        ? Object.values(grouped)
            .flat()
            .sort((a, b) => a.name.localeCompare(b.name))
        : [],
    [grouped]
  )

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const submit = async () => {
    const amount = Number(form.amount)
    const day = form.day ? Number(form.day) : null
    if (!form.name.trim()) return setError('Give the stream a name')
    if (!(amount > 0)) return setError('Enter an amount above $0')
    if ((creating || day !== null) && !(Number.isInteger(day) && day! >= 1 && day! <= 31)) {
      return setError('Pick a day from 1 to 31')
    }
    if (creating) {
      try {
        await create.mutateAsync([
          {
            name: form.name.trim(),
            amount,
            kind: form.kind,
            dayOfMonth: day!,
            categoryId: form.categoryId || null,
          },
        ])
        onClose()
      } catch (e) {
        setError(errorText(e, 'Could not add the bill'))
      }
      return
    }
    if (!stream) return
    try {
      await update.mutateAsync([
        stream.id,
        {
          name: form.name.trim(),
          // The amount shows in CAD; sent only when changed, so editing a
          // foreign-currency stream's name does not re-convert its amount.
          ...(amount !== Math.abs(stream.amount)
            ? { amount: stream.amount < 0 ? -amount : amount }
            : {}),
          categoryId: form.categoryId || null,
          dayOfMonth: day,
        },
      ])
      onClose()
    } catch (e) {
      setError(errorText(e, 'Could not save the stream'))
    }
  }

  const pending = update.isPending || create.isPending || ignore.isPending

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto rounded-card border-line bg-surface p-5 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold text-text">
            {creating ? 'Add a bill' : 'Edit recurring'}
          </DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {creating && (
            <div role="group" aria-label="Bill or income">
              <Segmented options={KINDS} value={form.kind} onChange={(v) => set('kind', v)} />
            </div>
          )}
          <Field label="Name" htmlFor="stream-name" hint="Payments are matched by this name.">
            <Input
              id="stream-name"
              className={INPUT}
              maxLength={100}
              aria-describedby="stream-name-hint"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Amount (CAD)" htmlFor="stream-amount">
              <Input
                id="stream-amount"
                className={INPUT}
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={form.amount}
                onChange={(e) => set('amount', e.target.value)}
              />
            </Field>
            <Field label="Day of month" htmlFor="stream-day">
              <Input
                id="stream-day"
                className={INPUT}
                type="number"
                inputMode="numeric"
                min={1}
                max={31}
                value={form.day}
                onChange={(e) => set('day', e.target.value)}
              />
            </Field>
          </div>
          <Field label="Category" htmlFor="stream-category">
            <select
              id="stream-category"
              className={SELECT}
              value={form.categoryId}
              onChange={(e) => set('categoryId', e.target.value)}
            >
              <option value="">No category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>

          {error && (
            <p role="alert" className="text-sm text-negative">
              {error}
            </p>
          )}

          <div
            className={`flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center ${
              creating ? 'sm:justify-end' : 'sm:justify-between'
            }`}
          >
            {!creating && (
              <button
                type="button"
                disabled={pending}
                onClick={async () => {
                  if (!stream) return
                  try {
                    await ignore.mutateAsync([{ id: stream.id }])
                    onClose()
                  } catch (e) {
                    setError(errorText(e, 'Could not stop tracking'))
                  }
                }}
                className="inline-flex min-h-11 items-center justify-center rounded-control px-3 text-sm font-medium text-negative transition-colors hover:bg-negative-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
              >
                Stop tracking
              </button>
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
                {update.isPending || create.isPending ? 'Saving…' : creating ? 'Add' : 'Save'}
              </button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string
  htmlFor: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium text-muted">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${htmlFor}-hint`} className="text-[13px] text-muted">
          {hint}
        </p>
      )}
    </div>
  )
}
