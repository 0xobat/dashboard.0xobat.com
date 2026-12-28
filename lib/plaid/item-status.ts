import { extractPlaidErrorCode, requiresReauth } from './error-messages'

/**
 * One rule for every path that talks to Plaid (the one sync in
 * lib/plaid/sync.ts, run by the cron, Sync, the webhook and a reconnect): when Plaid says the login itself is broken, the Item is
 * REAUTH_REQUIRED with Plaid's own code. Anything else (an outage, a slow
 * bank) leaves the status alone, so a brief outage never disables an Item.
 *
 * No Prisma import here: the Settings screen uses `connectionState` too.
 */

/** The status update a Plaid error calls for, or null when it is transient. */
export function itemStatusForError(
  error: unknown
): { status: 'REAUTH_REQUIRED'; errorCode: string } | null {
  const code = extractPlaidErrorCode(error)
  return requiresReauth(code) ? { status: 'REAUTH_REQUIRED', errorCode: code! } : null
}

/**
 * The status an ITEM/ERROR webhook sets: a login problem needs reconnecting.
 * Null for anything else (an outage, a slow bank): every later sync skips an
 * Item that is not ACTIVE, so a passing error must not disable it.
 */
export function itemStatusForWebhookError(
  code: string | null | undefined
): { status: 'REAUTH_REQUIRED'; errorCode: string } | null {
  return requiresReauth(code) ? { status: 'REAUTH_REQUIRED', errorCode: code! } : null
}

/**
 * Plaid's notices that access will end in about a week. The Item still works,
 * so it stays ACTIVE and keeps syncing; the code alone asks for a reconnect.
 */
const RECONNECT_SOON_CODES = new Set(['PENDING_DISCONNECT', 'PENDING_EXPIRATION'])

/** True while a bank still syncs but has asked for a reconnect before its access ends. */
export function reconnectSoon(status: string, errorCode: string | null | undefined): boolean {
  return status === 'ACTIVE' && !!errorCode && RECONNECT_SOON_CODES.has(errorCode)
}

/**
 * The status after a sync that worked, or null to leave it. A webhook can sync
 * an Item marked as failed; having worked, it goes back to ACTIVE so the cron
 * and Sync pick it up again. A login code stays until the owner reconnects.
 */
export function itemStatusAfterSync(
  status: string,
  errorCode: string | null
): { status: 'ACTIVE'; errorCode: string | null } | null {
  if (status !== 'ERROR' && status !== 'REAUTH_REQUIRED') return null
  if (errorCode && RECONNECT_SOON_CODES.has(errorCode)) return { status: 'ACTIVE', errorCode }
  if (status === 'ERROR' && !requiresReauth(errorCode)) return { status: 'ACTIVE', errorCode: null }
  return null
}

interface PlaidItemWriter {
  plaidItem: {
    update(args: {
      where: { id: string }
      data: { status: string; errorCode: string }
    }): PromiseLike<unknown>
  }
}

/**
 * Marks the Item REAUTH_REQUIRED when `error` says its login is broken.
 * Never throws: the caller is already handling `error`, and a failed status
 * write must not hide it. Returns whether the Item was marked.
 */
export async function markItemIfReauthRequired(
  db: PlaidItemWriter,
  plaidItemId: string,
  error: unknown
): Promise<boolean> {
  const next = itemStatusForError(error)
  if (!next) return false
  try {
    await db.plaidItem.update({ where: { id: plaidItemId }, data: next })
    return true
  } catch (writeError) {
    console.error(`Could not mark PlaidItem ${plaidItemId} ${next.status}:`, writeError)
    return false
  }
}

export type ConnectionState = 'connected' | 'syncing' | 'reconnect' | 'error' | 'other'

/**
 * What Settings shows for a connection. A login code reads as "needs
 * reconnecting" whichever status carries it (older rows hold ITEM_LOGIN_REQUIRED
 * under ERROR, from the webhook before it used this rule), and so does a bank
 * whose access is about to end (reconnectSoon). A healthy item reads
 * as connected, and as syncing only while a sync runs.
 */
export function connectionState(
  status: string,
  errorCode: string | null | undefined,
  syncing = false
): ConnectionState {
  if (status === 'REAUTH_REQUIRED' || reconnectSoon(status, errorCode)) return 'reconnect'
  if (status === 'ERROR') return requiresReauth(errorCode) ? 'reconnect' : 'error'
  if (status === 'ACTIVE') return syncing ? 'syncing' : 'connected'
  return 'other'
}
