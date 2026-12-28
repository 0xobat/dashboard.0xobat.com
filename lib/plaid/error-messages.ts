/**
 * Friendly user-facing messages for Plaid error codes.
 *
 * Plaid's API throws structured errors with an `error_code` field
 * (e.g., 'ITEM_LOGIN_REQUIRED', 'INSTITUTION_DOWN'). The default
 * `error_message` is engineer-facing; this module maps the codes that
 * users actually hit in the Connect / Reauth / Sync flows to short,
 * actionable messages.
 *
 * Coverage is deliberately narrow: only the codes likely to surface in
 * our Plaid flows. Unknown codes fall back to a generic message — we
 * don't try to enumerate every possible Plaid code.
 *
 * Reference: https://plaid.com/docs/errors/
 */

export interface PlaidUserMessage {
  title: string
  description: string
  /** True when the user can fix this themselves (re-auth, retry). */
  actionable: boolean
}

const PLAID_ERROR_MESSAGES: Record<string, PlaidUserMessage> = {
  // ITEM errors — credential / connection state
  ITEM_LOGIN_REQUIRED: {
    title: 'Bank credentials expired',
    description: 'Reconnect this bank to continue syncing transactions.',
    actionable: true,
  },
  INVALID_CREDENTIALS: {
    title: 'Invalid credentials',
    description: 'The username or password was rejected. Try again.',
    actionable: true,
  },
  INSUFFICIENT_CREDENTIALS: {
    title: 'Additional verification needed',
    description: 'This bank requires extra verification. Try connecting again.',
    actionable: true,
  },
  INVALID_MFA: {
    title: 'Verification code rejected',
    description: 'The verification code was incorrect. Try connecting again.',
    actionable: true,
  },
  ITEM_LOCKED: {
    title: 'Bank account locked',
    description: 'Log into your bank directly to unlock the account, then reconnect here.',
    actionable: true,
  },
  USER_SETUP_REQUIRED: {
    title: 'Bank setup needed',
    description: 'Log into your bank directly to complete account setup, then try again.',
    actionable: true,
  },
  PRODUCT_NOT_READY: {
    title: 'Bank data still loading',
    description: 'Plaid is still preparing this account. Try again in a few minutes.',
    actionable: true,
  },
  ITEM_NOT_FOUND: {
    title: 'This connection has ended',
    description:
      'Disconnect the bank in Settings, then connect it again and match its accounts. Your transactions are kept.',
    actionable: true,
  },

  // INSTITUTION errors — bank-side issues
  INSTITUTION_DOWN: {
    title: 'Bank is temporarily down',
    description: 'This is a problem on the bank’s side. Try again in a few minutes.',
    actionable: false,
  },
  INSTITUTION_NOT_RESPONDING: {
    title: 'Bank is slow to respond',
    description: 'The bank’s servers are sluggish. Wait a moment and try again.',
    actionable: true,
  },
  INSTITUTION_NO_LONGER_SUPPORTED: {
    title: 'Bank no longer supported',
    description: 'Plaid has removed support for this institution.',
    actionable: false,
  },
  INSTITUTION_NOT_AVAILABLE: {
    title: 'Bank temporarily unavailable',
    description: 'The bank is in maintenance. Try again later.',
    actionable: false,
  },

  // API errors — token state, rate limits, transient
  INVALID_PUBLIC_TOKEN: {
    title: 'Connection token expired',
    description: 'The connection attempt timed out. Start over and try again.',
    actionable: true,
  },
  INVALID_LINK_TOKEN: {
    title: 'Connection session expired',
    description: 'Refresh the page and try connecting again.',
    actionable: true,
  },
  RATE_LIMIT_EXCEEDED: {
    title: 'Too many requests',
    description: 'Too many connection attempts in a short window. Wait a minute, then retry.',
    actionable: true,
  },
  INTERNAL_SERVER_ERROR: {
    title: 'Plaid is having issues',
    description: 'A temporary problem on Plaid’s side. Try again shortly.',
    actionable: true,
  },
  PLANNED_MAINTENANCE: {
    title: 'Plaid maintenance in progress',
    description: 'Plaid is in scheduled maintenance. Try again later.',
    actionable: false,
  },

  // OAuth-specific
  OAUTH_STATE_ID_NOT_FOUND: {
    title: 'OAuth session lost',
    description: 'The bank’s redirect didn’t match an active session. Start the connection over.',
    actionable: true,
  },
}

PLAID_ERROR_MESSAGES.INVALID_ACCESS_TOKEN = PLAID_ERROR_MESSAGES.ITEM_NOT_FOUND!

/** Codes that mean Plaid no longer has the Item: update mode cannot open, and nothing is left to revoke. */
const CONNECTION_GONE_CODES = new Set(['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN'])

export function isConnectionGone(code: string | null | undefined): boolean {
  return !!code && CONNECTION_GONE_CODES.has(code)
}

const GENERIC_PLAID_ERROR: PlaidUserMessage = {
  title: 'Couldn’t connect bank',
  description: 'Something went wrong. Try again, or reach out if it persists.',
  actionable: true,
}

/**
 * Look up a friendly message for a Plaid error code. Falls back to a
 * generic message for codes we don't explicitly handle.
 */
export function getPlaidErrorMessage(code: string | undefined | null): PlaidUserMessage {
  if (!code) return GENERIC_PLAID_ERROR
  return PLAID_ERROR_MESSAGES[code] ?? GENERIC_PLAID_ERROR
}

/**
 * Extract a Plaid error code from a thrown error. Plaid's SDK wraps
 * errors as Axios responses where `err.response.data.error_code` holds
 * the canonical code string.
 *
 * Returns null if the error doesn't look like a Plaid SDK error.
 */
export function extractPlaidErrorCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null
  const maybeAxios = err as { response?: { data?: { error_code?: unknown } } }
  const code = maybeAxios.response?.data?.error_code
  return typeof code === 'string' ? code : null
}

/**
 * Codes where the connection is genuinely broken and only the user can fix it,
 * by going through Link update mode.
 *
 * Everything NOT on this list is transient — the bank is down, Plaid is slow,
 * data is still processing. Those must not disable an Item: a disabled Item is
 * skipped by every later sync (lib/plaid/sync-all.ts filters on status ACTIVE),
 * so treating a five-minute outage as terminal costs a manual reconnect.
 *
 * This list is deliberately short. The previous rule was "any HTTP 400 or 401",
 * which Plaid returns for institution outages and processing delays just as
 * readily as for expired logins.
 */
const REAUTH_REQUIRED_CODES = new Set([
  'ITEM_LOGIN_REQUIRED',
  'USER_PERMISSION_REVOKED',
  'INVALID_ACCESS_TOKEN',
  'ITEM_NOT_FOUND',
  'INVALID_CREDENTIALS',
  'ITEM_LOCKED',
])

/** True when the user must reconnect the Item before it can sync again. */
export function requiresReauth(code: string | null | undefined): boolean {
  return code !== null && code !== undefined && REAUTH_REQUIRED_CODES.has(code)
}
