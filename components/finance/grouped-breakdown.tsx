'use client'

import { useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { Segmented } from '@/components/ui/segmented'
import { formatAmount } from '@/components/ui/amount'
import { breakdownRows, type BreakdownItem } from '@/lib/finance/breakdown'

type View = 'category' | 'group'

interface GroupedBreakdownProps {
  breakdown: BreakdownItem[]
  /** Which side of the ledger to show. */
  kind: 'income' | 'expense'
  /** Carried into the drill-through link so the transaction list opens on the same month. */
  month: string
}

const VIEW_OPTIONS: { value: View; label: string }[] = [
  { value: 'category', label: 'Category' },
  { value: 'group', label: 'Group' },
]

export function GroupedBreakdown({ breakdown, kind, month }: GroupedBreakdownProps) {
  const [view, setView] = useState<View>('category')

  const rows = breakdownRows(breakdown, kind, view)
  // Bars and shares are of the positive rows; a net refund is listed after
  // them, with its direction in words as well as colour.
  const gross = rows.reduce((sum, r) => sum + Math.max(0, r.amount), 0)
  const largest = rows[0]?.amount ?? 0
  const barTone = kind === 'income' ? 'bg-positive-soft' : 'bg-negative-soft'

  return (
    <div className="flex flex-col">
      <div className="px-3 pb-3">
        <Segmented options={VIEW_OPTIONS} value={view} onChange={setView} />
      </div>

      {rows.length === 0 ? (
        <p className="px-5 pb-5 text-[15px] text-muted">
          {kind === 'income'
            ? 'No income recorded this month.'
            : 'No spending recorded this month.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2 pb-3">
          {rows.map((row) => {
            const reversed = row.amount < 0
            const share = gross > 0 && !reversed ? Math.round((row.amount / gross) * 100) : 0
            const width = largest > 0 && !reversed ? (row.amount / largest) * 98 : 0
            const content = (
              <>
                <span
                  aria-hidden="true"
                  className={cn('absolute inset-y-0 left-0 rounded-r-[14px]', barTone)}
                  style={{ width: `${width}%` }}
                />
                <span className="relative min-w-0 truncate">{row.label}</span>
                <span className="relative shrink-0 whitespace-nowrap tabular-nums">
                  {reversed ? (
                    kind === 'expense' ? (
                      <>
                        <span className="text-positive">+{formatAmount(row.amount)}</span>{' '}
                        <span className="text-muted">refund</span>
                      </>
                    ) : (
                      <>
                        −{formatAmount(row.amount)} <span className="text-muted">reversed</span>
                      </>
                    )
                  ) : (
                    <>
                      {formatAmount(row.amount)} <span className="text-muted">({share}%)</span>
                    </>
                  )}
                </span>
              </>
            )
            const rowClass =
              'relative flex min-h-[52px] items-center justify-between gap-3 px-5 text-base text-text'
            return (
              <li key={row.key}>
                {row.categoryId ? (
                  <Link
                    href={`/transactions?categoryId=${encodeURIComponent(row.categoryId)}&month=${encodeURIComponent(month)}`}
                    className={cn(
                      rowClass,
                      'hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2'
                    )}
                  >
                    {content}
                  </Link>
                ) : (
                  <div className={rowClass}>{content}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
