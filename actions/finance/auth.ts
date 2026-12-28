'use server'

import { isEmailAllowed } from '@/lib/auth/allowed-emails'
import { createClient } from '@/lib/supabase/server'

/**
 * Get the current authenticated user ID.
 *
 * Throws `Unauthorized` for a signed-out caller, and the same for a signed-in
 * one whose email is not in `ALLOWED_EMAILS` when that list is set
 * (lib/auth/allowed-emails.ts). Unset, every signed-in user passes.
 */
export async function getCurrentUserId(): Promise<string> {
  const supabase = await createClient()
  if (!supabase) {
    throw new Error('Supabase is not configured')
  }
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isEmailAllowed(user.email)) throw new Error('Unauthorized')
  return user.id
}
