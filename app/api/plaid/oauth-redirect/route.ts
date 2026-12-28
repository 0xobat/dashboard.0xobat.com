import { NextRequest, NextResponse } from 'next/server'

// Plaid OAuth state IDs are UUIDs
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(request: NextRequest) {
  const oauthStateId = request.nextUrl.searchParams.get('oauth_state_id')

  // Settings is where a sign-in resumes: the button that opened Plaid Link
  // (Connect, Reconnect or Choose accounts) finds its saved session there
  // (lib/plaid/link-session.ts) and needs oauth_state_id kept in the address.
  if (!oauthStateId || !UUID_RE.test(oauthStateId)) {
    return NextResponse.redirect(new URL('/settings?error=invalid_oauth_state', request.url))
  }

  return NextResponse.redirect(
    new URL(`/settings?oauth_state_id=${encodeURIComponent(oauthStateId)}`, request.url)
  )
}
