'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { usePlaidLink, type PlaidLinkOnExit, type PlaidLinkOnSuccess } from 'react-plaid-link'

interface PlaidUpdateLauncherProps {
  token: string
  /** The page address when a bank's redirect sign-in came back (usePlaidUpdateSession). */
  receivedRedirectUri?: string
  onSuccess: PlaidLinkOnSuccess
  onExit: PlaidLinkOnExit
}

/**
 * Opens Plaid Link once for one link token. Render it only while a token
 * exists, keyed by the token, so every attempt gets its own Plaid instance.
 *
 * Keeping `usePlaidLink` mounted across attempts (the old Reconnect and Choose
 * accounts buttons) broke the second tap: when the token is cleared,
 * react-plaid-link 4.x destroys its instance but keeps it in state, so
 * `ready` stays true. On the next token the button's effect ran with that
 * dead instance's `open()`, which does nothing, and the guard recorded the
 * token as opened, so the live instance was never opened. The button spun
 * until a reload.
 */
export function PlaidUpdateLauncher({
  token,
  receivedRedirectUri,
  onSuccess,
  onExit,
}: PlaidUpdateLauncherProps) {
  const { open, ready } = usePlaidLink({ token, receivedRedirectUri, onSuccess, onExit })
  const router = useRouter()
  const pathname = usePathname()
  const opened = useRef(false)

  useEffect(() => {
    if (ready && !opened.current) {
      opened.current = true
      open()
      // Drop oauth_state_id from the address so a refresh does not resume again.
      if (receivedRedirectUri) router.replace(pathname, { scroll: false })
    }
  }, [ready, open, receivedRedirectUri, router, pathname])

  return null
}
