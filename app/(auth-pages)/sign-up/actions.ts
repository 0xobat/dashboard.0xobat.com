'use server'

import { isEmailAllowed } from '@/lib/auth/allowed-emails'

/**
 * Whether this address may register here: always, unless `ALLOWED_EMAILS` is
 * set and it is not listed (lib/auth/allowed-emails.ts).
 *
 * A courtesy for the form, not the control: someone can call Supabase without
 * this page, so the proxy and `getCurrentUserId` refuse an unlisted account
 * again once it is signed in.
 */
export async function signUpAllowed(email: string): Promise<boolean> {
  return typeof email === 'string' && isEmailAllowed(email)
}
