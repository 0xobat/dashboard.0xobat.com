'use client'

import { useActionState } from 'react'
import { approveConsent, denyConsent } from './actions'

const BASE =
  'inline-flex min-h-11 w-full items-center justify-center rounded-control px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50'

export function ConsentButtons({ authorizationId }: { authorizationId: string }) {
  const [approveState, approve, approving] = useActionState(approveConsent, null)
  const [denyState, deny, denying] = useActionState(denyConsent, null)
  const busy = approving || denying
  const error = approveState?.error ?? denyState?.error

  return (
    <form className="flex flex-col gap-3">
      <input type="hidden" name="authorization_id" value={authorizationId} />
      {error ? (
        <p role="alert" className="rounded-control bg-negative-soft px-3 py-2 text-sm text-text">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-3 sm:flex-row">
        <button
          type="submit"
          formAction={deny}
          disabled={busy}
          className={`${BASE} border border-line-strong bg-surface-2 text-text hover:bg-surface-3`}
        >
          {denying ? 'Denying…' : 'Deny'}
        </button>
        <button
          type="submit"
          formAction={approve}
          disabled={busy}
          className={`${BASE} bg-accent text-accent-ink hover:bg-accent-hover`}
        >
          {approving ? 'Approving…' : 'Approve'}
        </button>
      </div>
    </form>
  )
}
