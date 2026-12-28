'use client'

import { Suspense, useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { usePlaidLink, type PlaidLinkError } from 'react-plaid-link'
import { Building2, Loader2, CheckCircle, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { getPlaidErrorMessage } from '@/lib/plaid/error-messages'
import type { AccountChoice, EligibleAccount } from '@/lib/plaid/link-accounts'
import { clearLinkSession, resumableSession, saveLinkSession } from '@/lib/plaid/link-session'
import { AccountSelectionModal } from './account-selection-modal'
import { AccountMappingModal } from './account-mapping-modal'

type ConnectionStep =
  | 'idle'
  | 'linking'
  | 'exchanging'
  | 'selecting'
  | 'mapping'
  | 'confirming'
  | 'done'
  | 'error'

const STEP_MESSAGES: Record<ConnectionStep, string> = {
  idle: 'Connect a bank',
  linking: 'Waiting for your bank…',
  exchanging: 'Setting up accounts…',
  selecting: 'Choose accounts',
  mapping: 'Match accounts',
  confirming: 'Connecting…',
  done: 'Connected',
  error: 'Try again',
}

interface PlaidLinkButtonProps {
  onSuccess?: () => void
  className?: string
}

interface SelectionData {
  plaidItemId: string
  institution: string
  requiresMapping: boolean
  accounts: AccountChoice[]
  /** All existing Accounts not linked to Plaid. Used to populate the mapping
   *  modal's dropdown beyond the single suggestedMatch. */
  eligibleAccounts: EligibleAccount[]
}

/**
 * PlaidLinkButton wraps the inner implementation in a Suspense boundary so
 * the inner's useSearchParams() (used to detect OAuth resume) doesn't
 * bail static prerender of any consumer page.
 */
export function PlaidLinkButton(props: PlaidLinkButtonProps) {
  return (
    <Suspense fallback={<PlaidLinkButtonFallback className={props.className} />}>
      <PlaidLinkButtonInner {...props} />
    </Suspense>
  )
}

function PlaidLinkButtonFallback({ className }: { className?: string }) {
  return (
    <button
      disabled
      className={cn(
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-chip bg-accent px-5 text-sm font-semibold text-accent-ink opacity-60 cursor-wait',
        className
      )}
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      Loading…
    </button>
  )
}

function PlaidLinkButtonInner({ onSuccess, className }: PlaidLinkButtonProps) {
  const [linkToken, setLinkToken] = useState<string | null>(null)
  const [step, setStep] = useState<ConnectionStep>('idle')
  const [error, setError] = useState<string | null>(null)
  /** The host has not set Plaid keys: a supported setup, shown as a note, not an error. */
  const [notSetUp, setNotSetUp] = useState(false)
  const [result, setResult] = useState<{
    institution?: string
    accounts?: number
  } | null>(null)
  const [selectionData, setSelectionData] = useState<SelectionData | null>(null)
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([])

  // OAuth resume detection: if we landed here via the bank's redirect, the
  // URL has `?oauth_state_id=<uuid>` and we must reuse the link_token from
  // before the redirect (cached in sessionStorage) to continue the Link
  // session — not fetch a fresh one.
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  // Null when Reconnect or Choose accounts opened Link: they resume their own.
  const savedSession = () =>
    typeof window === 'undefined'
      ? null
      : resumableSession(sessionStorage, searchParams.toString(), 'connect')

  // Capture OAuth-resume state ONCE at mount. We use the result
  // inside two effects: the link-token fetch (depends on isOAuthResume) and
  // the auto-open (also depends on it). After auto-open we strip
  // oauth_state_id from the URL — if isOAuthResume were derived live, that
  // strip would flip it to false, re-fire the fetch effect, and overwrite
  // the active session's link token. Kept in state, it is stable across the
  // URL change for the lifetime of the component.
  const [resumeToken] = useState(() => savedSession()?.token ?? null)
  const isOAuthResume = resumeToken !== null

  // Bumped to fetch a fresh link token after Link exits with an error (an
  // expired token: the page can stay open for hours as an installed app, and
  // link tokens last four hours).
  const [tokenRequest, setTokenRequest] = useState(0)

  // Fetch link token on mount (or restore the saved one for OAuth resume).
  useEffect(() => {
    let cancelled = false

    async function getOrFetchLinkToken() {
      try {
        if (resumeToken && tokenRequest === 0) {
          if (!cancelled) setLinkToken(resumeToken)
          return
        }

        const res = await fetch('/api/plaid/create-link-token', { method: 'POST' })
        const data = await res.json().catch(() => ({}))
        if (res.status === 503 && data?.code === 'PLAID_NOT_CONFIGURED') {
          if (!cancelled) setNotSetUp(true)
          return
        }
        if (!res.ok) {
          const msg = getPlaidErrorMessage(data?.plaidErrorCode)
          throw new Error(`${msg.title} — ${msg.description}`)
        }
        if (!cancelled) setLinkToken(data.link_token)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to initialize Plaid')
          setStep('error')
        }
      }
    }

    getOrFetchLinkToken()
    return () => {
      cancelled = true
    }
  }, [resumeToken, tokenRequest])

  const finalizeConnection = useCallback(
    async (plaidItemId: string, accountIds: string[], accountMappings?: Record<string, string>) => {
      try {
        const res = await fetch('/api/plaid/exchange-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            plaidItemId,
            selectedAccountIds: accountIds,
            accountMappings,
          }),
        })

        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          const msg = getPlaidErrorMessage(data?.plaidErrorCode)
          throw new Error(`${msg.title} — ${msg.description}`)
        }

        // Connection complete
        setResult({
          institution: data.institution,
          accounts: data.accounts?.length ?? 0,
        })
        setStep('done')
        setSelectionData(null)
        setSelectedAccountIds([])
        setTimeout(() => {
          setStep('idle')
          setResult(null)
        }, 5000)
        onSuccess?.()
      } catch (err) {
        // Nothing was saved and the server still holds the pending bank, so go
        // back to the choice: confirming it again is the retry.
        toast.error('Could not finish connecting', {
          description: err instanceof Error ? err.message : 'Try again in a moment.',
        })
        setStep('selecting')
      }
    },
    [onSuccess]
  )

  const handleSuccess = useCallback(
    async (publicToken: string) => {
      setError(null)
      setStep('exchanging')

      // Token is consumed; clear the OAuth-resume cache so a fresh connect
      // attempt later doesn't reuse a stale token.
      if (typeof window !== 'undefined') {
        clearLinkSession(sessionStorage)
      }

      try {
        // First call: get account list (no selectedAccountIds)
        const res = await fetch('/api/plaid/exchange-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ public_token: publicToken }),
        })

        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          const msg = getPlaidErrorMessage(data?.plaidErrorCode)
          throw new Error(`${msg.title} — ${msg.description}`)
        }

        if (data.requiresSelection) {
          // Show account selection modal
          setSelectionData({
            plaidItemId: data.plaidItemId,
            institution: data.institution,
            requiresMapping: data.requiresMapping,
            accounts: data.accounts,
            eligibleAccounts: data.eligibleAccounts ?? [],
          })
          setStep('selecting')
          return
        }

        // Shouldn't happen with new flow, but handle gracefully
        setResult({
          institution: data.institution,
          accounts: data.accounts?.length ?? 0,
        })
        setStep('done')
        setTimeout(() => {
          setStep('idle')
          setResult(null)
        }, 5000)
        onSuccess?.()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to connect bank')
        setStep('error')
      }
    },
    [onSuccess]
  )

  const handleSelectionConfirm = useCallback(
    (accountIds: string[]) => {
      if (!selectionData) return
      setSelectedAccountIds(accountIds)

      // Ask whenever there is an account to match, suggested or not: a new
      // account beside one already tracked would count its balance twice.
      if (selectionData.requiresMapping) {
        setStep('mapping')
        return
      }

      // Nothing to match — skip mapping and finalize directly
      setStep('confirming')
      finalizeConnection(selectionData.plaidItemId, accountIds)
    },
    [selectionData, finalizeConnection]
  )

  const handleSelectionCancel = useCallback(() => {
    // User cancelled — reset to idle (PlaidItem stays PENDING_MAPPING, harmless)
    setSelectionData(null)
    setSelectedAccountIds([])
    setStep('idle')
  }, [])

  const handleMappingConfirm = useCallback(
    async (mappings: Record<string, string>) => {
      if (!selectionData) return
      setStep('confirming')
      await finalizeConnection(selectionData.plaidItemId, selectedAccountIds, mappings)
    },
    [selectionData, selectedAccountIds, finalizeConnection]
  )

  // Skip mapping — explicit "create all new accounts" path. Finalizes with
  // empty mappings so every Plaid account becomes a fresh local Account.
  const handleMappingSkip = useCallback(() => {
    if (!selectionData) return
    setStep('confirming')
    finalizeConnection(selectionData.plaidItemId, selectedAccountIds, {})
  }, [selectionData, selectedAccountIds, finalizeConnection])

  // Back — return to the selection step without finalizing. The user keeps
  // their selected accountIds and can re-enter mapping after re-selecting.
  const handleMappingBack = useCallback(() => {
    setStep('selecting')
  }, [])

  // Cancel — abort the entire connection flow. Reset to idle, drop the
  // pending PlaidItem reference. The server-side PlaidItem stays in
  // PENDING_MAPPING state (harmless; orphaned items are ignored).
  const handleMappingCancel = useCallback(() => {
    setSelectionData(null)
    setSelectedAccountIds([])
    setStep('idle')
  }, [])

  // Read the step through the updater: react-plaid-link keeps the onExit it
  // was created with (when the token arrived, step 'idle'), so a closure over
  // `step` never saw 'linking' and closing Plaid left the button spinning.
  const handleExit = useCallback((err: PlaidLinkError | null) => {
    setStep((s) => (s === 'linking' ? 'idle' : s))
    if (err) {
      clearLinkSession(sessionStorage)
      setLinkToken(null)
      setTokenRequest((n) => n + 1)
    }
  }, [])

  const { open, ready } = usePlaidLink({
    token: linkToken,
    // For OAuth-bank resume, Plaid needs the URL the bank redirected to so
    // it can reconcile the OAuth state. window.location.href is correct
    // here — the URL still has `?oauth_state_id=...` until we strip it
    // post-resume (see the cleanup effect below).
    receivedRedirectUri:
      isOAuthResume && typeof window !== 'undefined' ? window.location.href : undefined,
    onSuccess: handleSuccess,
    onExit: handleExit,
  })

  // Auto-open Plaid Link when resuming from an OAuth redirect. The user
  // landed back on /settings without clicking anything — they expect the
  // bank flow to continue automatically once Plaid is ready.
  //
  // Once per mount: the step returns to 'idle' after a connection finishes or
  // is cancelled, and without the guard this reopened Plaid's full-screen
  // overlay (which locks page scrolling) over Settings each time.
  const autoOpenedRef = useRef(false)
  useEffect(() => {
    if (isOAuthResume && ready && step === 'idle' && !autoOpenedRef.current) {
      autoOpenedRef.current = true
      setStep('linking')
      open()
      // Strip oauth_state_id from the URL so a refresh doesn't re-trigger.
      router.replace(pathname, { scroll: false })
    }
  }, [isOAuthResume, ready, step, open, router, pathname])

  const isDisabled =
    !linkToken || !ready || (step !== 'idle' && step !== 'error' && step !== 'done')
  const isLoading = step === 'linking' || step === 'exchanging' || step === 'confirming'

  if (notSetUp) {
    return (
      <p className="text-sm leading-relaxed text-muted">
        Bank sync is not set up on this server.{' '}
        <Link href="/settings/import" className="text-accent hover:text-accent-hover">
          Import a CSV
        </Link>{' '}
        instead, or add Plaid keys (see the README).
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => {
          setStep('linking')
          setError(null)
          // Persist the link token so OAuth-bank flows can resume after
          // the bank redirects back to /settings.
          if (linkToken && typeof window !== 'undefined') {
            saveLinkSession(sessionStorage, { token: linkToken, mode: 'connect' })
          }
          open()
        }}
        disabled={isDisabled}
        className={cn(
          'inline-flex min-h-11 items-center justify-center gap-2 rounded-chip px-5 text-sm font-semibold transition-colors',
          step === 'done'
            ? 'bg-positive-soft text-positive'
            : step === 'error'
              ? 'border border-negative/50 bg-negative-soft text-negative hover:bg-negative-soft/80'
              : 'bg-accent text-accent-ink hover:bg-accent-hover',
          'disabled:cursor-not-allowed disabled:opacity-60',
          className
        )}
      >
        {isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : step === 'done' ? (
          <CheckCircle className="h-4 w-4" aria-hidden="true" />
        ) : step === 'error' ? (
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Building2 className="h-4 w-4" aria-hidden="true" />
        )}
        {STEP_MESSAGES[step]}
      </button>

      {/* Progress feedback */}
      {isLoading && (
        <p role="status" className="px-1 text-[13px] text-muted">
          {step === 'exchanging' && 'Setting up accounts and syncing transaction history…'}
          {step === 'linking' && 'Finish signing in with your bank in the Plaid window.'}
          {step === 'confirming' && 'Connecting accounts and syncing transactions…'}
        </p>
      )}

      {/* Success feedback */}
      {step === 'done' && result && (
        <p role="status" className="flex items-center gap-1.5 px-1 text-[13px] text-positive">
          <CheckCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {result.institution} connected, {result.accounts} account
          {result.accounts !== 1 ? 's' : ''} linked
        </p>
      )}

      {/* Error feedback */}
      {error && (
        <p role="alert" className="flex items-start gap-1.5 px-1 text-[13px] text-negative">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{error}</span>
        </p>
      )}

      {/* Account selection modal */}
      {step === 'selecting' && selectionData && (
        <AccountSelectionModal
          institution={selectionData.institution}
          accounts={selectionData.accounts}
          onConfirm={handleSelectionConfirm}
          onCancel={handleSelectionCancel}
          isSubmitting={false}
        />
      )}

      {/* Account mapping modal */}
      {(step === 'mapping' || step === 'confirming') && selectionData && (
        <AccountMappingModal
          institution={selectionData.institution}
          accounts={selectionData.accounts.filter((a) =>
            selectedAccountIds.includes(a.plaidAccountId)
          )}
          eligibleAccounts={selectionData.eligibleAccounts}
          onConfirm={handleMappingConfirm}
          onSkip={handleMappingSkip}
          onBack={handleMappingBack}
          onCancel={handleMappingCancel}
          isSubmitting={step === 'confirming'}
        />
      )}
    </div>
  )
}
