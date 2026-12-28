'use client'

import { useCallback, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useReauthorizePlaidItem } from '@/hooks/use-plaid'
import { usePlaidUpdateSession } from '@/hooks/use-plaid-update-session'
import { getPlaidErrorMessage, isConnectionGone } from '@/lib/plaid/error-messages'
import { PlaidUpdateLauncher } from '@/components/finance/plaid-update-launcher'
import { cn } from '@/lib/utils'

interface ReconnectButtonProps {
  plaidItemId: string
  /** Account or bank name, for the accessible label. */
  name: string
  className?: string
}

/**
 * Opens Plaid Link in update mode for an existing item, then marks it active
 * and syncs. Used on Accounts and in Settings › Connections.
 */
export function ReconnectButton({ plaidItemId, name, className }: ReconnectButtonProps) {
  const { link, open, close } = usePlaidUpdateSession(plaidItemId, 'reconnect')
  const [loading, setLoading] = useState(false)
  const reauthorize = useReauthorizePlaidItem()

  const start = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/plaid/create-link-token-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plaidItemId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        // A connection Plaid no longer has cannot be repaired, only replaced.
        const gone = isConnectionGone(data?.plaidErrorCode)
        const message = getPlaidErrorMessage(data?.plaidErrorCode)
        toast.error(gone ? message.title : 'Could not start reconnect', {
          description: gone ? message.description : undefined,
        })
        setLoading(false)
        return
      }
      open(data.link_token)
    } catch {
      toast.error('Could not start reconnect')
      setLoading(false)
    }
  }, [plaidItemId, open])

  const handleSuccess = useCallback(() => {
    reauthorize.mutate(plaidItemId)
    close()
    setLoading(false)
  }, [reauthorize, plaidItemId, close])

  const handleExit = useCallback(() => {
    close()
    setLoading(false)
  }, [close])

  const busy = loading || link !== null || reauthorize.isPending

  return (
    <button
      type="button"
      onClick={start}
      disabled={busy}
      aria-label={`Reconnect ${name}`}
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-chip bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-60',
        className
      )}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      Reconnect
      {link && (
        <PlaidUpdateLauncher
          key={link.token}
          token={link.token}
          receivedRedirectUri={link.receivedRedirectUri}
          onSuccess={handleSuccess}
          onExit={handleExit}
        />
      )}
    </button>
  )
}
