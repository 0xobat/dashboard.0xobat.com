/**
 * Content-Security-Policy for every page (sent from next.config.ts).
 *
 * The session cookies are readable by scripts, so the point is `connect-src`:
 * a script that should not be here can only call this site, Supabase and Plaid.
 *
 * - `'unsafe-inline'` scripts: Next's own inline scripts need it, and the
 *   alternative (a nonce per request) would make every page render on demand.
 * - Plaid Link: a script and a frame from its CDN, and calls to its API.
 * - No `form-action`: Approve on the consent page posts a form that ends in a
 *   redirect to the OAuth client, which browsers would block.
 */
export function contentSecurityPolicy({
  supabaseUrl,
  dev,
}: {
  supabaseUrl: string | undefined
  dev: boolean
}): string {
  const supabase = supabaseUrl && URL.canParse(supabaseUrl) ? [new URL(supabaseUrl).origin] : []
  const policy: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      "'unsafe-inline'",
      'https://cdn.plaid.com',
      // React's development build uses eval for error stacks.
      ...(dev ? ["'unsafe-eval'"] : []),
    ],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'connect-src': [
      "'self'",
      ...supabase,
      'https://production.plaid.com',
      'https://sandbox.plaid.com',
      // Hot reload.
      ...(dev ? ['ws:'] : []),
    ],
    'frame-src': ['https://cdn.plaid.com'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'frame-ancestors': ["'none'"],
  }
  return Object.entries(policy)
    .map(([name, values]) => [name, ...values].join(' '))
    .join('; ')
}
