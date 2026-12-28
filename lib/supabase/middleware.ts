import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { type NextRequest, NextResponse } from 'next/server'
import { isEmailAllowed, NOT_ALLOWED_REASON } from '@/lib/auth/allowed-emails'
import { showsSplash, SPLASH_PATH } from '@/lib/splash'

export const updateSession = async (request: NextRequest) => {
  try {
    // Check if Supabase environment variables are configured
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      return NextResponse.redirect(new URL('/sign-in', request.url))
    }

    // Create an unmodified response
    let response = NextResponse.next({
      request: {
        headers: request.headers,
      },
    })

    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          get(name: string) {
            return request.cookies.get(name)?.value
          },
          set(name: string, value: string, options: CookieOptions) {
            request.cookies.set({
              name,
              value,
              ...options,
            })
            response = NextResponse.next({
              request: {
                headers: request.headers,
              },
            })
            response.cookies.set({
              name,
              value,
              ...options,
            })
          },
          remove(name: string, options: CookieOptions) {
            request.cookies.set({
              name,
              value: '',
              ...options,
            })
            response = NextResponse.next({
              request: {
                headers: request.headers,
              },
            })
            response.cookies.set({
              name,
              value: '',
              ...options,
            })
          },
        },
      }
    )

    // Refresh session if it exists
    const {
      data: { user },
    } = await supabase.auth.getUser()

    // Handle public routes
    const publicPaths = ['/sign-in', '/sign-up', '/auth/callback', '/forgot-password', SPLASH_PATH]
    const isPublicPath = publicPaths.some((path) => request.nextUrl.pathname.startsWith(path))

    // Signed in, but not on the server's list (ALLOWED_EMAILS, when set): end
    // the session and say why. On a public page the page itself is the answer,
    // and redirecting from it would loop if the cookie could not be cleared.
    if (user && !isEmailAllowed(user.email)) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
      if (isPublicPath) return response
      const signInUrl = new URL('/sign-in', request.url)
      signInUrl.searchParams.set('reason', NOT_ALLOWED_REASON)
      const refused = NextResponse.redirect(signInUrl)
      // signOut cleared the session cookies on `response`; the redirect must carry that.
      for (const cookie of response.cookies.getAll()) refused.cookies.set(cookie)
      return refused
    }

    // If user is not signed in and the route is protected, redirect to sign-in
    if (!user && !isPublicPath) {
      // "Session expired" only for someone who had a session: a first visit has no auth cookie.
      const hadSession = request.cookies.getAll().some((c) => /^sb-.*-auth-token/.test(c.name))
      // A stranger at the front door gets the splash page; anyone who has
      // signed in here before, or followed a link to a page, gets sign-in.
      if (showsSplash(request.nextUrl.pathname, request.nextUrl.search, hadSession)) {
        return NextResponse.redirect(new URL(SPLASH_PATH, request.url))
      }
      const signInUrl = new URL('/sign-in', request.url)
      // A consent link from an OAuth client is usually a first visit, not an
      // expired session. redirectTo keeps the authorization_id for the return.
      const isConsent = request.nextUrl.pathname.startsWith('/oauth/')
      if (isConsent) signInUrl.searchParams.set('reason', 'auth-required')
      else if (hadSession) signInUrl.searchParams.set('reason', 'session-expired')
      const sourcePath = request.nextUrl.pathname + request.nextUrl.search
      if (sourcePath !== '/' && !sourcePath.startsWith('/sign-in')) {
        signInUrl.searchParams.set('redirectTo', sourcePath)
      }
      return NextResponse.redirect(signInUrl)
    }

    // If user is signed in and they're on a public path, redirect to dashboard
    if (user && isPublicPath) {
      return NextResponse.redirect(new URL('/', request.url))
    }

    // Otherwise, continue with the request
    return response
  } catch (e) {
    console.error('Supabase middleware error:', e)

    // On error, it's safer to redirect to sign-in
    if (request.nextUrl.pathname !== '/sign-in') {
      const signInUrl = new URL('/sign-in', request.url)
      signInUrl.searchParams.set('reason', 'session-expired')
      return NextResponse.redirect(signInUrl)
    }

    return NextResponse.next({
      request: {
        headers: request.headers,
      },
    })
  }
}
