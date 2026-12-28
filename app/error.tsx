'use client'

import { useEffect } from 'react'
import Link from 'next/link'

/**
 * Shown when a page throws while drawing. It draws no app shell, so it still
 * works when the shell is what broke, and on the signed-out pages.
 */
export default function ErrorPage({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string }
  unstable_retry: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-6 text-center text-text">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="max-w-sm text-[15px] text-muted">
        This page could not be shown. Nothing you saved is lost.
      </p>
      <button
        type="button"
        onClick={() => unstable_retry()}
        className="inline-flex min-h-11 items-center rounded-control bg-accent px-5 text-sm font-medium text-accent-ink hover:bg-accent-hover"
      >
        Try again
      </button>
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:text-accent-hover"
      >
        Go to the dashboard
      </Link>
    </main>
  )
}
