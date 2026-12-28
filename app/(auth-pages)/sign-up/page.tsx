'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import Link from 'next/link'
import { NOT_ALLOWED_MESSAGE } from '@/lib/auth/allowed-emails'
import { signUpAllowed } from './actions'

export default function SignUp() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const router = useRouter()

  // Only create Supabase client if environment variables are available
  const supabase = (() => {
    try {
      return createClient()
    } catch {
      return null
    }
  })()

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase) {
      toast.error('Configuration error', {
        description: 'Auth is not configured — contact admin.',
      })
      return
    }
    setLoading(true)

    try {
      // Asked of the server first: the list (ALLOWED_EMAILS) is not sent to the browser.
      if (!(await signUpAllowed(email))) {
        toast.error('Sign-up refused', { description: NOT_ALLOWED_MESSAGE })
        return
      }

      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      })

      if (error) throw error

      router.push('/sign-in?reason=check-email')
    } catch (error) {
      const msg = (error as Error).message || 'Something went wrong. Try again.'
      toast.error('Sign-up failed', { description: msg })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex flex-col">
      <h1 className="text-xl font-semibold text-text">Create an account</h1>
      <p className="mt-1 text-sm text-muted">
        Already have an account?{' '}
        <Link className="font-medium text-accent hover:text-accent-hover" href="/sign-in">
          Sign in
        </Link>
      </p>

      <form onSubmit={handleSignUp} className="mt-6 flex flex-col gap-1.5 [&>input]:mb-3">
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
        <p className="-mt-2 mb-1 text-[13px] text-faint">At least 6 characters.</p>

        <button
          type="submit"
          className="mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-control bg-accent px-4 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-50"
          disabled={loading}
        >
          {loading ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </div>
  )
}
