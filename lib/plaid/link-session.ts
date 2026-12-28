/**
 * The Plaid Link session a bank's redirect sign-in comes back to. Such a bank
 * leaves the page and returns to /settings?oauth_state_id=…, and Plaid only
 * continues with the link token Link was opened with. So whoever opens Link
 * saves its token here with what it was for, and on return only that opener
 * picks it up. No React or Prisma, pinned by tests/unit/plaid-link-session.spec.ts.
 */

const STORAGE_KEY = 'plaid-link-session'

export type LinkMode = 'connect' | 'reconnect' | 'accounts'

export interface LinkSession {
  token: string
  mode: LinkMode
  /** The connection being updated; none for a new one. */
  plaidItemId?: string
}

type SessionStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function saveLinkSession(storage: SessionStore, session: LinkSession): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(session))
}

export function clearLinkSession(storage: SessionStore): void {
  storage.removeItem(STORAGE_KEY)
}

/** The saved session when `search` says a bank just sent the user back and it is this opener's. */
export function resumableSession(
  storage: SessionStore,
  search: string,
  mode: LinkMode,
  plaidItemId?: string
): LinkSession | null {
  if (!new URLSearchParams(search).get('oauth_state_id')) return null
  try {
    const session = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null') as LinkSession | null
    if (typeof session?.token !== 'string') return null
    return session.mode === mode && session.plaidItemId === plaidItemId ? session : null
  } catch {
    return null
  }
}
