'use client'

import Link from 'next/link'
import { Briefcase } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { LoadError } from '@/components/ui/load-error'
import { Skeleton } from '@/components/ui/skeleton'
import { useProfile } from '@/hooks/use-profile'
import { loadFailed } from '@/lib/query-state'
import { BusinessScreen } from './business-screen'

/** /business: the screen while the Business module is on, and where to turn it on while it is off. */
export function BusinessGate() {
  const profile = useProfile()

  if (profile.data?.businessEnabled) return <BusinessScreen />
  if (loadFailed(profile)) {
    return (
      <div className="rounded-card border border-line bg-surface">
        <LoadError title="Could not load your settings" onRetry={() => void profile.refetch()} />
      </div>
    )
  }
  if (!profile.data) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading business">
        <Skeleton className="h-36 rounded-card" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    )
  }
  return (
    <div className="rounded-card border border-line bg-surface">
      <EmptyState
        icon={Briefcase}
        title="The Business module is off"
        description="Turn it on in Settings to see cash, spend, revenue and unpaid invoices from a business-bank snapshot recorded through the API (Venn, for example)."
        action={
          <Link
            href="/settings#modules"
            className="inline-flex min-h-11 items-center font-medium text-accent hover:text-accent-hover"
          >
            Open Settings
          </Link>
        }
      />
    </div>
  )
}
