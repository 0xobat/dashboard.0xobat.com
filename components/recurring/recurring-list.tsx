'use client'

import { Pencil } from 'lucide-react'
import { Amount } from '@/components/ui/amount'
import type { RecurringItem } from '@/actions/finance/recurring'
import { shortDate } from './format'
import { StatusChip } from './status-chip'

/** One group (Income or Expenses) of this month's streams. */
export function RecurringList({
  items,
  onEdit,
}: {
  items: RecurringItem[]
  onEdit: (item: RecurringItem) => void
}) {
  return (
    <ul className="flex flex-col overflow-hidden rounded-card border border-line bg-surface">
      {items.map((item) => (
        <li key={item.id} className="border-b border-line last:border-b-0">
          <button
            type="button"
            onClick={() => onEdit(item)}
            aria-label={`Edit ${item.name}`}
            className="group flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent md:px-5"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[15px] font-medium text-text">{item.name}</span>
              <span className="truncate text-[13px] text-muted">
                {[
                  shortDate(item.expectedDate),
                  item.accountName ?? 'Any account',
                  item.categoryName,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Amount
                value={item.amount > 0 ? item.amount : Math.abs(item.amount)}
                signed={item.amount > 0}
                className="text-[15px] font-medium"
              />
              <StatusChip paid={item.paid} />
              <Pencil
                className="hidden size-4 text-faint group-hover:text-muted md:block"
                aria-hidden="true"
              />
            </div>
          </button>
        </li>
      ))}
    </ul>
  )
}
