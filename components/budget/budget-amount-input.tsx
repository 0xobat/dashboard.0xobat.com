'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useSetBudgetAmount } from '@/hooks/use-budget'
import { cn } from '@/lib/utils'
import { displayBudget, parseBudgetInput } from './budget-input-format'

export interface BudgetAmountInputProps {
  month: string
  kind: 'category' | 'group'
  id: string
  name: string
  amount: number
  /** True when a stored row (zero included) resolves for the month. */
  hasBudget: boolean
  /** Reads as plain text until hovered or focused, and is as wide as its amount. */
  quiet?: boolean
}

/** Inline budget editor. Saves on blur or Enter; empty removes this month's line, 0 sets a zero budget. */
export function BudgetAmountInput({
  month,
  kind,
  id,
  name,
  amount,
  hasBudget,
  quiet = false,
}: BudgetAmountInputProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const save = useSetBudgetAmount()
  const cancelled = useRef(false)
  const plain = displayBudget(amount, hasBudget)
  // "1,730" reads as text; parseBudgetInput drops the comma.
  const shown = quiet ? plain.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : plain
  const value = draft ?? shown
  const placeholder = quiet ? 'no target' : '—'

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      setDraft(null)
      return
    }
    if (draft === null) return
    if (draft === shown) {
      setDraft(null)
      return
    }
    const parsed = parseBudgetInput(draft)
    if (Number.isNaN(parsed)) {
      toast.error('Enter an amount like 120 or 120.50')
      setDraft(null)
      return
    }
    // "120.5" over a shown "120.50" is the same budget.
    if (hasBudget && parsed === amount) {
      setDraft(null)
      return
    }
    save.mutate(
      {
        month,
        categoryId: kind === 'category' ? id : null,
        groupId: kind === 'group' ? id : null,
        amount: parsed,
      },
      {
        onSettled: () => setDraft(null),
        onError: () => toast.error(`Could not save the budget for ${name}`),
      }
    )
  }

  return (
    <div
      className={cn('relative text-base md:text-sm', quiet ? '-mr-2 shrink-0' : 'w-full')}
      style={quiet ? { width: `calc(${(value || placeholder).length}ch + 1.75rem)` } : undefined}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2',
          quiet ? 'left-2 text-muted' : 'left-2.5 text-faint',
          quiet && value === '' && 'hidden'
        )}
      >
        $
      </span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={hasBudget ? `Budget for ${name}` : `Budget for ${name}, not set`}
        placeholder={placeholder}
        value={value}
        disabled={save.isPending}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            cancelled.current = true
            e.currentTarget.blur()
          }
        }}
        className={cn(
          'h-11 w-full rounded-control border bg-transparent text-right text-base text-text tabular-nums placeholder:text-faint md:text-sm',
          'disabled:opacity-60',
          quiet
            ? 'border-transparent pr-2 pl-4 hover:border-line-strong focus:border-line-strong'
            : 'border-line-strong pr-2.5 pl-6'
        )}
      />
    </div>
  )
}
