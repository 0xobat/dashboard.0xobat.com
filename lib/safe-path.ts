// Stands in for this site's address: only whether the input leaves it matters.
const BASE = 'http://localhost'

/**
 * Where to go after sign-in: the given path if it stays on this site, else `/`.
 *
 * Resolved with the URL parser the browser uses, because a prefix check misses
 * what the parser rewrites: `/\evil.com` and `/<tab>/evil.com` both mean
 * `//evil.com`. Dot segments can also leave a path that starts with `//`
 * (`/.//evil.com`), so the resolved path is checked too.
 */
export function safePath(input: string | null): string {
  if (!input?.startsWith('/') || !URL.canParse(input, BASE)) return '/'
  const url = new URL(input, BASE)
  if (url.origin !== BASE || url.pathname.startsWith('//')) return '/'
  return url.pathname + url.search + url.hash
}
