'use client'

import Link from 'next/link'
import { CalendarCheck } from 'lucide-react'
import { useReviewNotice } from '@/hooks/use-monthly-review'
import { reviewMonthLabel } from './format'

/** Home notice: "Review <last month>" while last month is not reviewed. */
export function ReviewNotice() {
  const { data } = useReviewNotice()
  if (!data) return null

  return (
    <Link
      href={`/review/${data.month}`}
      className="flex min-h-[52px] items-center gap-3 rounded-[16px] border border-line bg-surface px-4 text-sm text-text hover:bg-surface-2"
    >
      <CalendarCheck size={18} aria-hidden="true" className="shrink-0 text-accent" />
      <span className="min-w-0 grow truncate">Review {reviewMonthLabel(data.month, false)}</span>
      <span className="shrink-0 font-medium text-accent">Start</span>
    </Link>
  )
}
