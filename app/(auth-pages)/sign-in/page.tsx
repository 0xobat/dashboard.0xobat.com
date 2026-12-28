'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { NOT_ALLOWED_MESSAGE } from '@/lib/auth/allowed-emails'
import { safePath } from '@/lib/safe-path'
import { createClient } from '@/lib/supabase/client'

type ToastKind = 'success' | 'error' | 'info' | 'warning'

const REASON_TOASTS: Record<string, { kind: ToastKind; title: string; description?: string }> = {
  'session-expired': {
    kind: 'info',
    title: 'Session expired',
    description: 'Sign in again to continue.',
  },
  'auth-required': {
    kind: 'info',
    title: 'Sign in required',
    description: 'Sign in to access that page.',
  },
  'signed-out': {
    kind: 'success',
    title: 'Signed out',
    description: 'See you next time.',
  },
  'email-verified': {
    kind: 'success',
    title: 'Email verified',
    description: 'You can sign in now.',
  },
  'verification-failed': {
    kind: 'error',
    title: 'Verification failed',
    description: 'The link may have expired — try signing up again.',
  },
  // Sent by the proxy when ALLOWED_EMAILS is set and this address is not on it.
  'not-allowed': {
    kind: 'error',
    title: 'Signed out',
    description: NOT_ALLOWED_MESSAGE,
  },
  'check-email': {
    kind: 'info',
    title: 'Check your email',
    description: 'We sent you a verification link.',
  },
}

function showToast(kind: ToastKind, title: string, description?: string) {
  toast[kind](title, description ? { description } : undefined)
}

function SignInForm() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const router = useRouter()
  const search = useSearchParams()
  const fired = useRef(false)

  // Only create Supabase client if environment variables are available
  const supabase = (() => {
    try {
      return createClient()
    } catch {
      return null
    }
  })()

  useEffect(() => {
    if (fired.current) return
    fired.current = true

    const reason = search.get('reason')

    if (reason && REASON_TOASTS[reason]) {
      const cfg = REASON_TOASTS[reason]
      showToast(cfg.kind, cfg.title, cfg.description)
    }

    if (reason) {
      // Strip transient params but preserve redirectTo so refresh doesn't re-fire
      const redirectTo = search.get('redirectTo')
      const next = new URLSearchParams()
      if (redirectTo) next.set('redirectTo', redirectTo)
      const qs = next.toString()
      router.replace(qs ? `/sign-in?${qs}` : '/sign-in', { scroll: false })
    }
  }, [search, router])

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase) {
      showToast('error', 'Configuration error', 'Auth is not configured — contact admin.')
      return
    }
    setLoading(true)

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (error) throw error

      const destination = safePath(search.get('redirectTo'))
      router.push(destination)
      router.refresh()
    } catch (error) {
      const msg = (error as Error).message || 'Something went wrong. Try again.'
      showToast('error', 'Sign-in failed', msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex flex-col">
      <h1 className="text-xl font-semibold text-text">Sign in</h1>
      <form onSubmit={handleSignIn} className="mt-6 flex flex-col gap-1.5 [&>input]:mb-3">
        <label htmlFor="email" className="text-sm font-medium text-muted">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          placeholder="your@email.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          className="min-h-11 w-full rounded-control border border-line-strong bg-bg px-3 text-base text-text placeholder:text-faint focus:border-accent"
        />

        <label htmlFor="password" className="text-sm font-medium text-muted">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          placeholder="••••••••"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          className="min-h-11 w-full rounded-control border border-line-strong bg-bg px-3 text-base text-text placeholder:text-faint focus:border-accent"
        />

        <button
          type="submit"
          className="mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-control bg-accent px-4 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-50"
          disabled={loading}
        >
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}

export default function SignIn() {
  return (
    <Suspense fallback={null}>
      <SignInForm />
    </Suspense>
  )
}
