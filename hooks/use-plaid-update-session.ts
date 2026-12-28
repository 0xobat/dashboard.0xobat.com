'use client'

import { useCallback, useState } from 'react'
import {
  clearLinkSession,
  resumableSession,
  saveLinkSession,
  type LinkMode,
} from '@/lib/plaid/link-session'

interface UpdateLink {
  token: string
  /** Set when a bank's redirect sign-in just came back: Link continues from it. */
  receivedRedirectUri?: string
}

/**
 * The link token of one Plaid Link update (Reconnect, Choose accounts) and
 * its resume after a bank that signs in on its own page. Render
 * PlaidUpdateLauncher while `link` is set.
 */
export function usePlaidUpdateSession(plaidItemId: string, mode: Exclude<LinkMode, 'connect'>) {
  const [link, setLink] = useState<UpdateLink | null>(() => {
    if (typeof window === 'undefined') return null
    const saved = resumableSession(sessionStorage, window.location.search, mode, plaidItemId)
    return saved ? { token: saved.token, receivedRedirectUri: window.location.href } : null
  })

  const open = useCallback(
    (token: string) => {
      saveLinkSession(sessionStorage, { token, mode, plaidItemId })
      setLink({ token })
    },
    [mode, plaidItemId]
  )

  const close = useCallback(() => {
    clearLinkSession(sessionStorage)
    setLink(null)
  }, [])

  return { link, open, close }
}
