'use server'

import { redirect } from 'next/navigation'
import { checkRedirectUrl, parseAuthorizationId, signInPathFor } from '@/lib/oauth/consent'
import { loadAuthorizationRequest } from './load'

export type DecisionState = { error: string } | null

async function decide(decision: 'approve' | 'deny', formData: FormData): Promise<DecisionState> {
  const parsed = parseAuthorizationId(formData.get('authorization_id'))
  if (!parsed.ok) return { error: parsed.reason }

  // Load the request again: the form value is only a pointer, so the signed-in
  // user and the client's registered redirect URI come from Supabase, not the page.
  const loaded = await loadAuthorizationRequest(parsed.id)
  switch (loaded.kind) {
    case 'not-configured':
      return { error: 'Sign-in is not configured on this server.' }
    case 'signed-out':
      return redirect(signInPathFor(parsed.id))
    case 'failed':
      return { error: loaded.message }
    case 'redirect':
      return redirect(loaded.url)
  }

  const { supabase, details } = loaded
  const options = { skipBrowserRedirect: true }
  const { data, error } =
    decision === 'approve'
      ? await supabase.auth.oauth.approveAuthorization(parsed.id, options)
      : await supabase.auth.oauth.denyAuthorization(parsed.id, options)

  if (error || !data) {
    console.error(`oauth consent: ${decision} failed`, error?.status ?? 'no data')
    return { error: 'Supabase did not accept the answer. Start the connection again.' }
  }

  const target = checkRedirectUrl(data.redirect_url, details.redirect_uri)
  if (!target) {
    return {
      error: 'Supabase returned a redirect that does not match the app. Nothing was opened.',
    }
  }
  redirect(target)
}

export async function approveConsent(_prev: DecisionState, formData: FormData) {
  return decide('approve', formData)
}

export async function denyConsent(_prev: DecisionState, formData: FormData) {
  return decide('deny', formData)
}
