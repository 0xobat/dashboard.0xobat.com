'use client'

import { useCallback, useState } from 'react'
import { Building2, Loader2, Unplug, ArrowDownUp, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  usePlaidItems,
  useDisconnectPlaidItem,
  useSyncBanks,
  usePlaidConnected,
} from '@/hooks/use-plaid'
import { usePlaidUpdateSession } from '@/hooks/use-plaid-update-session'
import { linkPlaidAccounts, syncPlaidAccounts } from '@/actions/finance'
import { AccountMappingModal } from '@/components/finance/account-mapping-modal'
import { AccountSelectionModal } from '@/components/finance/account-selection-modal'
import { PlaidLinkButton } from '@/components/finance/plaid-link-button'
import { ReconnectButton } from '@/components/finance/reconnect-button'
import { PlaidUpdateLauncher } from '@/components/finance/plaid-update-launcher'
import { staleAccounts } from '@/lib/finance/account-status'
import { connectionState, type ConnectionState } from '@/lib/plaid/item-status'
import { LoadError } from '@/components/ui/load-error'
import { Skeleton } from '@/components/ui/loading-skeleton'
import { IconTile } from '@/components/ui/icon-tile'
import { ActionButton, IconButton, SettingsDialog } from '@/components/settings/settings-ui'

// Static class strings: Tailwind cannot extract dynamic class names.
const STATUS_VARIANTS: Record<ConnectionState, { label: string; className: string; dot: string }> =
  {
    connected: { label: 'Connected', className: 'text-positive', dot: 'bg-positive' },
    syncing: { label: 'Syncing', className: 'text-muted', dot: 'bg-faint' },
    reconnect: { label: 'Needs reconnecting', className: 'text-accent', dot: 'bg-accent' },
    error: { label: 'Sync error', className: 'text-negative', dot: 'bg-negative' },
    other: { label: '', className: 'text-muted', dot: 'bg-faint' },
  }

function StatusLabel({
  status,
  errorCode,
  syncing,
}: {
  status: string
  errorCode: string | null
  /** True only while a sync runs. */
  syncing: boolean
}) {
  const variant = STATUS_VARIANTS[connectionState(status, errorCode, syncing)]
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] ${variant.className}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${variant.dot}`} />
      {variant.label || status}
    </span>
  )
}

function formatLastSynced(dateString: string | Date | null): string {
  if (!dateString) return 'Never'
  const date = new Date(dateString)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / (1000 * 60))

  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins} min ago`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours} h ago`
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays} ${diffDays === 1 ? 'day' : 'days'} ago`
}

type PlaidItem = NonNullable<ReturnType<typeof usePlaidItems>['data']>[number]

/** Days since the bank last sent Plaid data, once past the stale limit; null while fresh. */
function staleDays(item: PlaidItem): number | null {
  const accounts = item.plaidAccounts
    .filter((a) => a.isActive)
    .map((a) => ({ name: a.name, plaidAccounts: [a] }))
  return staleAccounts(accounts, Date.now())[0]?.days ?? null
}

type AccountChoices = Awaited<ReturnType<typeof syncPlaidAccounts>>

function ManageAccountsButton({ plaidItemId }: { plaidItemId: string }) {
  const { link, open, close } = usePlaidUpdateSession(plaidItemId, 'accounts')
  const [loading, setLoading] = useState(false)
  // Accounts Plaid shares that the app does not have, for the user to pick from.
  const [choice, setChoice] = useState<AccountChoices | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[] | null>(null)
  const refresh = usePlaidConnected()

  const handleManage = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/plaid/create-link-token-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plaidItemId, accountSelection: true }),
      })
      if (!res.ok) throw new Error('Failed to create update token')
      const data = await res.json()
      open(data.link_token)
    } catch {
      toast.error('Could not open account selection')
      setLoading(false)
    }
  }, [plaidItemId, open])

  const handleSuccess = useCallback(async () => {
    close()
    setLoading(true)
    // Sync accounts after the user adds or removes some in Plaid Link, then
    // refresh what the page shows (the row's account count, Accounts).
    try {
      const result = await syncPlaidAccounts(plaidItemId)
      if (result.available.length > 0) setChoice(result)
    } catch (e) {
      console.error('Failed to sync accounts after update:', e)
      toast.error('Could not update the accounts for this bank')
    }
    refresh()
    setLoading(false)
  }, [plaidItemId, refresh, close])

  const handleExit = useCallback(() => {
    close()
    setLoading(false)
  }, [close])

  const closeChoice = () => {
    setChoice(null)
    setSelectedIds(null)
  }

  const addAccounts = async (ids: string[], mappings: Record<string, string>) => {
    setLoading(true)
    try {
      const { added } = await linkPlaidAccounts(plaidItemId, ids, mappings)
      toast.success(added === 1 ? '1 account added' : `${added} accounts added`)
      closeChoice()
    } catch (e) {
      console.error('Failed to link accounts:', e)
      toast.error('Could not add the accounts', { description: 'Nothing was changed. Try again.' })
    }
    refresh()
    setLoading(false)
  }

  const handleSelected = (ids: string[]) => {
    if (choice && choice.eligibleAccounts.length > 0) setSelectedIds(ids)
    else void addAccounts(ids, {})
  }

  return (
    <>
      <ActionButton onClick={handleManage} disabled={loading}>
        {loading ? (
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
        ) : (
          <Settings2 size={16} aria-hidden="true" />
        )}
        Choose accounts
        {link && (
          <PlaidUpdateLauncher
            key={link.token}
            token={link.token}
            receivedRedirectUri={link.receivedRedirectUri}
            onSuccess={handleSuccess}
            onExit={handleExit}
          />
        )}
      </ActionButton>
      {choice && !selectedIds && (
        <AccountSelectionModal
          institution={choice.institution}
          accounts={choice.available}
          onConfirm={handleSelected}
          onCancel={closeChoice}
          isSubmitting={loading}
        />
      )}
      {choice && selectedIds && (
        <AccountMappingModal
          institution={choice.institution}
          accounts={choice.available.filter((a) => selectedIds.includes(a.plaidAccountId))}
          eligibleAccounts={choice.eligibleAccounts}
          onConfirm={(mappings) => void addAccounts(selectedIds, mappings)}
          onSkip={() => void addAccounts(selectedIds, {})}
          onBack={() => setSelectedIds(null)}
          onCancel={closeChoice}
          isSubmitting={loading}
        />
      )}
    </>
  )
}

export function PlaidSettings() {
  const { data: items, isLoading, refetch } = usePlaidItems()
  const disconnect = useDisconnectPlaidItem()
  const syncTransactions = useSyncBanks()
  const handlePlaidConnected = usePlaidConnected()

  // Disconnect-confirmation state. Holds id+name of the item the user clicked
  // Disconnect on; null means no confirm dialog open.
  const [pendingDisconnect, setPendingDisconnect] = useState<{
    id: string
    institutionName: string
  } | null>(null)

  const handleConfirmDisconnect = useCallback(() => {
    if (!pendingDisconnect) return
    const id = pendingDisconnect.id
    disconnect.mutate(id, {
      onSettled: () => setPendingDisconnect(null),
    })
  }, [pendingDisconnect, disconnect])

  const linkButtonClass =
    'min-h-11 rounded-control px-4 normal-case tracking-normal text-sm font-medium'

  // Loading state: skeleton rows that mirror the institution rows.
  if (isLoading) {
    return (
      <div aria-busy="true" aria-label="Loading connections">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-0"
          >
            <Skeleton className="h-9 w-9 rounded-[10px]" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-20" />
            </div>
          </div>
        ))}
      </div>
    )
  }

  // Never "no banks connected" here: that invites linking the same bank twice.
  if (!items) {
    return <LoadError title="Could not load your banks" onRetry={() => void refetch()} />
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center">
        <IconTile icon={Building2} tone="accent" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-base text-text">No banks connected</span>
          <span className="text-[13px] text-muted">
            Connect a bank to sync transactions and balances automatically.
          </span>
        </div>
        <PlaidLinkButton className={linkButtonClass} onSuccess={handlePlaidConnected} />
      </div>
    )
  }

  return (
    <div>
      <ul className="divide-y divide-line">
        {items.map((item) => (
          <li key={item.id} className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <IconTile icon={Building2} tone="neutral" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-base text-text">
                  {item.institutionName ?? 'Unnamed bank'}
                </span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted">
                  <StatusLabel
                    status={item.status}
                    errorCode={item.errorCode}
                    syncing={syncTransactions.isPending}
                  />
                  <span aria-hidden="true">·</span>
                  <span>
                    {item.plaidAccounts.length}{' '}
                    {item.plaidAccounts.length === 1 ? 'account' : 'accounts'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Synced {formatLastSynced(item.lastSyncedAt).toLowerCase()}</span>
                  {/* Plaid can answer while its own copy of the bank's data is old. */}
                  {staleDays(item) !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-negative">Bank data is {staleDays(item)} days old</span>
                    </>
                  )}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-12 md:pl-0">
              {['reconnect', 'error'].includes(connectionState(item.status, item.errorCode)) && (
                <ReconnectButton plaidItemId={item.id} name={item.institutionName ?? 'bank'} />
              )}
              {item.status === 'ACTIVE' && <ManageAccountsButton plaidItemId={item.id} />}
              <IconButton
                label={`Disconnect ${item.institutionName ?? 'bank'}`}
                onClick={() =>
                  setPendingDisconnect({
                    id: item.id,
                    institutionName: item.institutionName ?? 'this bank',
                  })
                }
                disabled={disconnect.isPending}
                className="hover:text-negative"
              >
                <Unplug size={18} aria-hidden="true" />
              </IconButton>
            </div>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
        <ActionButton
          onClick={() => syncTransactions.mutate(undefined)}
          disabled={syncTransactions.isPending}
        >
          {syncTransactions.isPending ? (
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          ) : (
            <ArrowDownUp size={16} aria-hidden="true" />
          )}
          Sync now
        </ActionButton>
        <PlaidLinkButton className={linkButtonClass} onSuccess={handlePlaidConnected} />
      </div>

      <SettingsDialog
        open={pendingDisconnect !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDisconnect(null)
        }}
        dismissable={!disconnect.isPending}
        title={`Disconnect ${pendingDisconnect?.institutionName ?? 'bank'}?`}
        description="Syncing stops for this bank. Existing transactions and balance history are kept, and you can reconnect later from this page."
        footer={
          <>
            <ActionButton
              onClick={() => setPendingDisconnect(null)}
              disabled={disconnect.isPending}
            >
              Cancel
            </ActionButton>
            <ActionButton
              variant="danger"
              onClick={handleConfirmDisconnect}
              disabled={disconnect.isPending}
            >
              {disconnect.isPending ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : (
                <Unplug size={16} aria-hidden="true" />
              )}
              {disconnect.isPending ? 'Disconnecting' : 'Disconnect'}
            </ActionButton>
          </>
        }
      />
    </div>
  )
}
