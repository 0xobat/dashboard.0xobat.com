'use client'

import Link from 'next/link'
import { useState } from 'react'
import { AlertCircle, ChevronRight, ListChecks } from 'lucide-react'
import { useAccounts } from '@/hooks/use-accounts'
import { useUncategorizedCount } from '@/hooks/use-transactions'
import { useCurrentMonth } from '@/hooks/use-finance-reports'
import { useReviewNotice } from '@/hooks/use-monthly-review'
import { ReviewNotice } from '@/components/review/review-notice'
import { staleAccounts } from '@/lib/finance/account-status'

/** Review banner (needs-review count), a stale-account notice and the monthly review notice. */
export function DashboardNotices() {
  const { data: reviewCount } = useUncategorizedCount(useCurrentMonth())
  const { data: accounts } = useAccounts()
  const { data: reviewNotice } = useReviewNotice()
  // Captured once per mount so render stays pure.
  const [now] = useState(() => Date.now())

  const pending = reviewCount ?? 0

  const stale = staleAccounts(accounts ?? [], now)
  const worst = stale[0]

  if (pending === 0 && !worst && !reviewNotice) return null

  return (
    <div className="flex flex-col gap-3 lg:col-span-2">
      {pending > 0 ? (
        <Link
          href="/transactions?uncategorized=true"
          className="flex min-h-16 items-center gap-3.5 rounded-[16px] bg-accent px-4 text-accent-ink hover:bg-accent-hover"
        >
          <ListChecks size={26} strokeWidth={2} aria-hidden="true" className="shrink-0" />
          <span className="flex min-w-0 grow flex-col gap-0.5">
            <span className="text-base font-semibold">Review your transactions</span>
            <span className="text-[13px]">{pending} remaining</span>
          </span>
          <ChevronRight size={22} aria-hidden="true" className="shrink-0" />
        </Link>
      ) : null}
      {worst ? (
        <Link
          href="/accounts"
          className="flex min-h-[52px] items-center gap-3 rounded-[16px] border border-line bg-surface px-4 text-sm text-text hover:bg-surface-2"
        >
          <AlertCircle size={18} aria-hidden="true" className="shrink-0 text-negative" />
          <span className="min-w-0 grow truncate">
            {worst.name} hasn&rsquo;t synced in {worst.days} days
            {stale.length > 1 ? ` (and ${stale.length - 1} more)` : ''}
          </span>
          <span className="shrink-0 font-medium text-accent">Fix</span>
        </Link>
      ) : null}
      <ReviewNotice />
    </div>
  )
}
