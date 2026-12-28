'use client'

import Link from 'next/link'
import { ArrowDownToLine, CircleHelp, Receipt } from 'lucide-react'
import { WidgetCard } from '@/components/ui/widget-card'
import { Amount } from '@/components/ui/amount'
import { IconTile } from '@/components/ui/icon-tile'
import { useTransactions } from '@/hooks/use-transactions'
import { WidgetEmpty, WidgetError, WidgetLoading } from './widget-states'

const ROWS = 5

/** The five latest transactions, linking through to the full list. */
export function RecentTransactionsWidget() {
  const { data, isLoading, refetch } = useTransactions({ take: ROWS })
  const rows = data ?? []

  let body: React.ReactNode
  if (isLoading) {
    body = <WidgetLoading height="h-40" />
  } else if (!data) {
    body = <WidgetError message="Could not load transactions." onRetry={() => void refetch()} />
  } else if (rows.length === 0) {
    body = (
      <WidgetEmpty
        message="No transactions yet. Connect a bank or import a CSV in Settings."
        actionLabel="Open Settings"
        actionHref="/settings"
      />
    )
  } else {
    body = (
      <ul className="divide-y divide-line">
        {rows.map((t) => {
          const amount = Number(t.amount)
          const income = Number.isFinite(amount) && amount > 0
          const needsCategory = !t.category && !t.isTransfer
          const detail = [
            needsCategory ? 'Needs a category' : t.isTransfer ? 'Transfer' : t.category?.name,
            t.isPending ? 'pending' : null,
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <li key={t.id}>
              <Link
                href="/transactions"
                className="flex min-h-[60px] items-center gap-3 px-5 py-2.5 hover:bg-surface-2"
              >
                <IconTile
                  icon={needsCategory ? CircleHelp : income ? ArrowDownToLine : Receipt}
                  tone={needsCategory ? 'accent' : income ? 'positive' : 'neutral'}
                />
                <span className="flex min-w-0 grow flex-col gap-0.5">
                  <span className="truncate text-[15px]">{t.description}</span>
                  {detail ? (
                    <span
                      className={`truncate text-[13px] ${needsCategory ? 'text-accent' : 'text-muted'}`}
                    >
                      {detail}
                    </span>
                  ) : null}
                </span>
                <Amount
                  value={income ? amount : Math.abs(amount)}
                  signed={income}
                  className="shrink-0 text-[15px] font-medium"
                />
              </Link>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <WidgetCard title="Recent transactions" subtitle="All transactions" href="/transactions" flush>
      {body}
    </WidgetCard>
  )
}
