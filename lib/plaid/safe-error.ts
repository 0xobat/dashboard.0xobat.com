/**
 * A one-line description of a thrown error that is safe to log.
 *
 * Plaid's SDK throws AxiosErrors, and logging one whole prints its `config`,
 * whose `data` is the request body: the Item's access token (and, on the
 * token exchange, the public token). That put a production access token in
 * the Vercel logs. Log this instead: Plaid's own error fields, the HTTP
 * status and the endpoint path, never the request.
 *
 * No Prisma import, pinned by tests/unit/plaid-safe-error.spec.ts.
 */
export function plaidErrorForLog(error: unknown): string {
  if (typeof error !== 'object' || error === null) return String(error)

  const e = error as {
    message?: unknown
    isAxiosError?: unknown
    config?: { url?: unknown }
    response?: {
      status?: unknown
      data?: {
        error_type?: unknown
        error_code?: unknown
        error_message?: unknown
        request_id?: unknown
      }
    }
  }

  if (e.isAxiosError !== true && !e.response) {
    return typeof e.message === 'string' ? e.message : 'Unknown error'
  }

  const parts: string[] = []
  const status = e.response?.status
  if (typeof status === 'number') parts.push(`HTTP ${status}`)
  const path = endpointPath(e.config?.url)
  if (path) parts.push(path)

  const data = e.response?.data
  for (const key of ['error_type', 'error_code', 'error_message', 'request_id'] as const) {
    const value = data?.[key]
    if (typeof value === 'string' && value) parts.push(`${key}=${value}`)
  }

  // No Plaid body (a timeout, a dropped socket): the transport message says what happened.
  if (!data && typeof e.message === 'string') parts.push(e.message)
  return parts.join(' ')
}

/** The path of a request URL, without its query string. */
function endpointPath(url: unknown): string | null {
  if (typeof url !== 'string') return null
  try {
    return new URL(url).pathname
  } catch {
    return url.split('?')[0] ?? null
  }
}
