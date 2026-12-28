/**
 * Pure helpers for the OAuth consent page (`/oauth/consent`).
 *
 * Supabase's OAuth 2.1 server sends the browser to the consent page with an
 * `authorization_id` query parameter. supabase-js puts that id straight into a
 * request path (`/oauth/authorizations/<id>`) without encoding it, so it is
 * checked against a strict character set before any call. Everything a client
 * registered (its name, its website) is untrusted text: it is shown as plain
 * text only, never as HTML, and never used as a link.
 *
 * The browser is only ever sent to a `redirect_url` that Supabase returned, and
 * only when it passes `checkRedirectUrl`.
 */

/** Supabase ids are UUIDs or url-safe random strings. No dots, slashes or `%`. */
const AUTHORIZATION_ID = /^[A-Za-z0-9_-]{8,128}$/

export type ParsedAuthorizationId = { ok: true; id: string } | { ok: false; reason: string }

/** Reads `authorization_id` from Next's `searchParams` (or a FormData value). */
export function parseAuthorizationId(raw: unknown): ParsedAuthorizationId {
  if (Array.isArray(raw)) {
    return { ok: false, reason: 'The link has more than one authorization id.' }
  }
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ok: false, reason: 'The link has no authorization id.' }
  }
  if (!AUTHORIZATION_ID.test(raw)) {
    return { ok: false, reason: 'The authorization id in the link is not valid.' }
  }
  return { ok: true, id: raw }
}

/** The sign-in URL that brings a signed-out visitor back to this request. */
export function signInPathFor(authorizationId: string): string {
  const back = `/oauth/consent?${new URLSearchParams({ authorization_id: authorizationId })}`
  return `/sign-in?${new URLSearchParams({ reason: 'auth-required', redirectTo: back })}`
}

/** Splits Supabase's space-separated scope string, dropping blanks and repeats. */
export function parseScopes(scope: unknown): string[] {
  if (typeof scope !== 'string') return []
  const seen = new Set<string>()
  for (const part of scope.split(/\s+/)) {
    if (part) seen.add(part.slice(0, 64))
  }
  return [...seen].slice(0, 20)
}

const SCOPE_LABELS: Record<string, string> = {
  openid: 'Confirm who you are',
  email: 'See your email address',
  profile: 'See your basic profile',
  phone: 'See your phone number',
}

/** A plain-words label for a scope, or null when the scope has no known label. */
export function scopeLabel(scope: string): string | null {
  return SCOPE_LABELS[scope] ?? null
}

/** The client's display name: trimmed, without control characters, capped. */
export function clientDisplayName(name: unknown): string {
  if (typeof name !== 'string') return 'An unnamed app'
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim()
  if (!clean) return 'An unnamed app'
  return clean.length > 80 ? `${clean.slice(0, 79)}…` : clean
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function parseAllowedUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.username || url.password) return null
  if (url.protocol === 'https:') return url
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) return url
  return null
}

/** The host of the client's registered redirect URI, for display. */
export function redirectHost(redirectUri: unknown): string | null {
  return parseAllowedUrl(redirectUri)?.host ?? null
}

/**
 * Returns the URL to send the browser to, or null when it must not be used.
 *
 * The URL must be absolute `https:` (or `http:` on a loopback host), carry no
 * credentials, and, when the client's registered redirect URI is known, have
 * the same origin and path as that URI. Supabase appends the code or error and
 * the state as query parameters, so the query is not compared.
 */
export function checkRedirectUrl(
  redirectUrl: unknown,
  registeredRedirectUri?: string
): string | null {
  const url = parseAllowedUrl(redirectUrl)
  if (!url) return null
  if (registeredRedirectUri !== undefined) {
    const registered = parseAllowedUrl(registeredRedirectUri)
    if (!registered) return null
    if (url.origin !== registered.origin || url.pathname !== registered.pathname) return null
  }
  return url.toString()
}
