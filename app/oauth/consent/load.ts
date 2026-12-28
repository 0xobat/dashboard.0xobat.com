import { createClient } from '@/lib/supabase/server'
import { checkRedirectUrl } from '@/lib/oauth/consent'
import type { OAuthAuthorizationDetails } from '@supabase/supabase-js'

type Supabase = NonNullable<Awaited<ReturnType<typeof createClient>>>

export type LoadedRequest =
  | { kind: 'not-configured' }
  | { kind: 'signed-out' }
  | { kind: 'failed'; message: string }
  /** Already approved before: Supabase answered with where to go. */
  | { kind: 'redirect'; url: string }
  | { kind: 'consent'; supabase: Supabase; details: OAuthAuthorizationDetails }

const EXPIRED =
  'This sign-in request has expired or was already used. Start the connection again from the app that sent you here.'

/**
 * Loads one authorization request for the signed-in user. The id must already
 * have passed `parseAuthorizationId`.
 */
export async function loadAuthorizationRequest(authorizationId: string): Promise<LoadedRequest> {
  const supabase = await createClient()
  if (!supabase) return { kind: 'not-configured' }

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { kind: 'signed-out' }

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
  if (error || !data) {
    console.error('oauth consent: authorization details failed', error?.status ?? 'no data')
    return { kind: 'failed', message: EXPIRED }
  }

  if (!('authorization_id' in data)) {
    const url = checkRedirectUrl(data.redirect_url)
    if (!url)
      return { kind: 'failed', message: 'Supabase returned a redirect that is not allowed.' }
    return { kind: 'redirect', url }
  }

  if (data.authorization_id !== authorizationId || data.user?.id !== user.id) {
    return { kind: 'failed', message: 'This sign-in request belongs to a different account.' }
  }

  return { kind: 'consent', supabase, details: data }
}
