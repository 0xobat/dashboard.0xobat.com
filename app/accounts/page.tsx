'use client'

import Link from 'next/link'
import { Plus, RefreshCw } from 'lucide-react'
import { NetWorthTracker } from '@/components/finance/net-worth-tracker'
import { AppShell } from '@/components/shell/app-shell'
import { usePlaidItems, useSyncBanks } from '@/hooks/use-plaid'
import { cn } from '@/lib/utils'

const ICON_BUTTON =
  'flex h-11 w-11 items-center justify-center rounded-[10px] text-text hover:bg-surface-2 disabled:opacity-50'

export default function AccountsPage() {
  const refresh = useSyncBanks()
  // The same query the tracker below reads. With no bank connected there is
  // nothing to sync, so the button is left out (manual and imported accounts).
  const hasBanks = (usePlaidItems().data?.length ?? 0) > 0

  const actions = (
    <>
      {hasBanks ? (
        <button
          type="button"
          aria-label="Sync all accounts"
          className={ICON_BUTTON}
          disabled={refresh.isPending}
          onClick={() => refresh.mutate(undefined)}
        >
          <RefreshCw
            size={22}
            strokeWidth={1.75}
            aria-hidden="true"
            className={cn(refresh.isPending && 'animate-spin')}
          />
        </button>
      ) : null}
      <Link href="/settings/accounts" aria-label="Add account" className={ICON_BUTTON}>
        <Plus size={24} strokeWidth={1.75} aria-hidden="true" />
      </Link>
    </>
  )

  return (
    <AppShell title="Accounts" actions={actions}>
      <NetWorthTracker />
    </AppShell>
  )
}
