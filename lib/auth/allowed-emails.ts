/**
 * The optional sign-in allowlist, `ALLOWED_EMAILS`: comma-separated addresses,
 * compared trimmed and without regard to case.
 *
 * Unset or empty means everyone Supabase lets in is allowed, so a deployment
 * that never sets it behaves as before. Supabase's "Allow new users to sign
 * up" switch is the first control; this is the second, for when that switch
 * is left on or turned back on by mistake.
 *
 * Pure: no Next or Supabase import, so the proxy, server code and unit specs
 * can all load it.
 */

/** Shown on the sign-in and sign-up pages. */
export const NOT_ALLOWED_MESSAGE = 'This account is not allowed on this server.'

/** The `reason` the proxy sends a refused user to the sign-in page with. */
export const NOT_ALLOWED_REASON = 'not-allowed'

/** The listed addresses, lower-cased; empty when there is no allowlist. */
export function parseAllowedEmails(raw: string | null | undefined): string[] {
  if (!raw) return []
  return [
    ...new Set(
      raw
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length > 0)
    ),
  ]
}

/**
 * Whether this address may use the server. With no allowlist, always true.
 * With one, an account that has no email (it cannot be listed) is refused.
 */
export function isEmailAllowed(
  email: string | null | undefined,
  raw: string | null | undefined = process.env.ALLOWED_EMAILS
): boolean {
  const allowed = parseAllowedEmails(raw)
  if (allowed.length === 0) return true
  const address = email?.trim().toLowerCase()
  return !!address && allowed.includes(address)
}
