/**
 * The per-user profile, time zone and module switches (Settings › Profile and Modules).
 * Pure: shared by the server action that saves them and the form that edits
 * them. Pinned by tests/unit/profile.spec.ts.
 */

import { parseTimeZone } from './time-zone'

export const DISPLAY_NAME_MAX = 40

export interface Profile {
  /** Name in the account menu; null shows the start of the email instead. */
  displayName: string | null
  /** IANA zone name; "today" and "this month" are read in it. */
  timeZone: string
  /** The Business module (Venn snapshots). Off hides every Business surface. */
  businessEnabled: boolean
}

export type ProfilePatch = Partial<Profile>

/**
 * The name as it is saved: trimmed, inner runs of whitespace as one space, and
 * null when nothing is left. Throws, with a message meant for the form, when
 * it is not text or is longer than 40 characters.
 */
export function normaliseDisplayName(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw new Error('Display name must be text')
  const name = value.replace(/\s+/g, ' ').trim()
  if (name === '') return null
  if ([...name].length > DISPLAY_NAME_MAX) {
    throw new Error(`Display name can be at most ${DISPLAY_NAME_MAX} characters`)
  }
  return name
}

/** Checks a change from the browser; only the fields it names are returned. */
export function parseProfilePatch(patch: unknown): ProfilePatch {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Invalid settings')
  }
  const { displayName, timeZone, businessEnabled } = patch as Record<string, unknown>
  const data: ProfilePatch = {}
  if (displayName !== undefined) data.displayName = normaliseDisplayName(displayName)
  if (timeZone !== undefined) data.timeZone = parseTimeZone(timeZone)
  if (businessEnabled !== undefined) {
    if (typeof businessEnabled !== 'boolean') throw new Error('Invalid module setting')
    data.businessEnabled = businessEnabled
  }
  return data
}

/** The name the account menu shows: the saved one, else the email before the @. */
export function shownName(
  displayName: string | null | undefined,
  email: string | null | undefined
): string {
  if (displayName) return displayName
  const at = email?.indexOf('@') ?? -1
  return at > 0 ? email!.slice(0, at) : (email ?? '')
}
