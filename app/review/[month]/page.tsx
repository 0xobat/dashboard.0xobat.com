import Link from 'next/link'
import { List } from 'lucide-react'
import { AppShell } from '@/components/shell/app-shell'
import { ReviewWalkthrough } from '@/components/review/review-walkthrough'
import { BackLink } from '@/components/settings/settings-ui'

export default async function ReviewMonthPage({ params }: { params: Promise<{ month: string }> }) {
  const { month } = await params

  const actions = (
    <Link
      href="/review"
      aria-label="All months"
      className="flex h-11 w-11 items-center justify-center rounded-[10px] text-text hover:bg-surface-2"
    >
      <List size={22} strokeWidth={1.75} aria-hidden="true" />
    </Link>
  )

  return (
    <AppShell title="Monthly review" actions={actions}>
      <div>
        <BackLink href="/review" label="All months" />
      </div>
      <ReviewWalkthrough month={month} />
    </AppShell>
  )
}
