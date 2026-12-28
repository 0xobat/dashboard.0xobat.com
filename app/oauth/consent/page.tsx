import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Check, ShieldAlert } from 'lucide-react'
import {
  clientDisplayName,
  parseAuthorizationId,
  parseScopes,
  redirectHost,
  scopeLabel,
  signInPathFor,
} from '@/lib/oauth/consent'
import { ConsentButtons } from './consent-buttons'
import { loadAuthorizationRequest } from './load'

export const metadata: Metadata = {
  title: 'Allow access',
  robots: { index: false, follow: false },
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-bg px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-text">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <p className="text-center text-[22px] font-semibold tracking-[-0.01em] text-text">
          Finance Hub
        </p>
        <div className="rounded-card border border-line bg-surface p-6 sm:p-8">{children}</div>
      </div>
    </main>
  )
}

function Refused({ message }: { message: string }) {
  return (
    <Frame>
      <div className="flex flex-col gap-3">
        <span className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] bg-negative-soft text-negative">
          <ShieldAlert size={18} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <h1 className="text-lg font-semibold text-text">Can&apos;t continue this sign-in</h1>
        <p className="text-base text-muted">{message}</p>
        <p className="text-sm text-faint">Nothing was shared.</p>
      </div>
    </Frame>
  )
}

export default async function ConsentPage({ searchParams }: Props) {
  const parsed = parseAuthorizationId((await searchParams).authorization_id)
  if (!parsed.ok) return <Refused message={parsed.reason} />

  const loaded = await loadAuthorizationRequest(parsed.id)
  switch (loaded.kind) {
    case 'not-configured':
      return <Refused message="Sign-in is not configured on this server." />
    case 'signed-out':
      return redirect(signInPathFor(parsed.id))
    case 'failed':
      return <Refused message={loaded.message} />
    case 'redirect':
      return redirect(loaded.url)
  }

  const { details } = loaded
  const host = redirectHost(details.redirect_uri)
  if (!host) return <Refused message="The app's redirect address is not allowed." />

  const name = clientDisplayName(details.client?.name)
  const scopes = parseScopes(details.scope)

  return (
    <Frame>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <h1 className="text-lg font-semibold break-words text-text">
            Allow {name} to use your account?
          </h1>
          <p className="text-base text-muted">
            It gets a token that signs in as you. The finance hub decides what that token can read
            or change.
          </p>
        </div>

        <dl className="flex flex-col divide-y divide-line rounded-control border border-line bg-surface-2 text-sm">
          <div className="flex items-start justify-between gap-3 px-3 py-2.5">
            <dt className="shrink-0 text-muted">Signed in as</dt>
            <dd className="min-w-0 truncate text-right text-text">{details.user.email}</dd>
          </div>
          <div className="flex items-start justify-between gap-3 px-3 py-2.5">
            <dt className="shrink-0 text-muted">Sends you back to</dt>
            <dd className="min-w-0 truncate text-right text-text">{host}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted">It asks to</h2>
          {scopes.length === 0 ? (
            <p className="text-sm text-text">Use your account (no extra scopes requested).</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {scopes.map((scope) => {
                const label = scopeLabel(scope)
                return (
                  <li key={scope} className="flex items-start gap-2 text-sm text-text">
                    <Check size={16} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" />
                    <span className="min-w-0 break-words">
                      {label ? (
                        <>
                          {label} <span className="text-faint">({scope})</span>
                        </>
                      ) : (
                        scope
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <ConsentButtons authorizationId={details.authorization_id} />
      </div>
    </Frame>
  )
}
