/**
 * Push endpoints are fetched server-side by web-push, so a stored endpoint is
 * an outbound request target. Only the browser push services are accepted,
 * which keeps a crafted subscription from turning the sender into an SSRF.
 * Pure, pinned by tests/unit/notification-endpoint.spec.ts.
 */

/** Each host is allowed exactly or as a dot-suffix (`*.host`). */
export const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  'push.apple.com',
  'notify.windows.com',
] as const

export const MAX_ENDPOINT_LENGTH = 2000

export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > MAX_ENDPOINT_LENGTH) return false
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.port !== '' || url.username !== '' || url.password !== '') return false
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  return PUSH_SERVICE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}
