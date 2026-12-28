'use server'

import { parseProfilePatch, type Profile, type ProfilePatch } from '@/lib/finance/profile'
import { readSettings, writeSettings } from '@/lib/finance/user-settings'
import { getCurrentUserId } from './auth'

async function loadProfile(userId: string): Promise<Profile> {
  const { displayName, timeZone, businessEnabled } = await readSettings(userId)
  return { displayName, timeZone, businessEnabled }
}

/** The display name, time zone and module switches, for the shell and Settings. */
export async function getProfile(): Promise<Profile> {
  return loadProfile(await getCurrentUserId())
}

/** Saves the display name, the time zone or a module switch. Turning a module off deletes nothing. */
export async function updateProfile(patch: ProfilePatch): Promise<Profile> {
  const userId = await getCurrentUserId()
  const data = parseProfilePatch(patch)
  if (Object.keys(data).length > 0) await writeSettings(userId, data, 'update_profile')
  return loadProfile(userId)
}
