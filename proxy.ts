import { updateSession } from '@/lib/supabase/middleware'
import type { NextRequest } from 'next/server'

export async function proxy(request: NextRequest) {
  const response = await updateSession(request)
  // The OAuth consent page must never be framed (clickjacking an Approve
  // click) or cached (it shows a one-time authorization request).
  // Referrer-Policy is same-origin, not no-referrer: under no-referrer the
  // browser sends `Origin: null` on the Approve/Deny server action POST, and
  // Next's CSRF check then aborts it. same-origin still sends no Referer (and
  // so no authorization_id) to the client or any other site.
  // The Content-Security-Policy, with frame-ancestors 'none', comes from
  // next.config.ts like every other page's; setting one here would replace it.
  if (request.nextUrl.pathname.startsWith('/oauth/')) {
    response.headers.set('X-Frame-Options', 'DENY')
    response.headers.set('Cache-Control', 'no-store')
    response.headers.set('Referrer-Policy', 'same-origin')
  }
  return response
}

// Which paths the sign-in check runs for: everything except the API (it has
// its own guards), Next's build output, the auth pages, and the files at the
// root of /public.
//
// Those files are excluded because, self-hosted, the proxy does run for them
// (on Vercel the CDN serves them first). /favicon-32x32.png then got a 307 to
// sign-in, and next/image, which fetches its source server-side without
// session cookies, received HTML instead of a PNG and returned 400 "The
// requested resource isn't a valid image": a broken sidebar logo. The browser
// also fetches sw.js (the web push service worker) without following
// redirects, so a 307 would fail its registration.
//
// The extension group is for a single path segment only (`[^/]+`), which is
// where /public's files and /manifest.webmanifest are. Without that limit any
// address ending in .png skipped the check, so /review/x.png reached a page.
// A folder added to /public needs its own entry here
// (tests/unit/proxy-matcher.spec.ts checks both).
export const config = {
  matcher: [
    '/((?!api/|_next/static/|_next/image|auth/callback|sign-in|sign-up|forgot-password|sw\\.js$|[^/]+\\.(?:png|jpg|jpeg|gif|svg|webp|avif|ico|txt|xml|webmanifest)$).*)',
  ],
}
