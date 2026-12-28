/**
 * The user's time zone (Settings › Profile): the one place that owns the
 * default, the check and the picker's list. "Today" and "this month" are read
 * in it everywhere. Pure, pinned by tests/unit/time-zone.spec.ts.
 */

/** The zone of a user who has not chosen one, and the column's default. */
export const DEFAULT_TIME_ZONE = 'America/Toronto'

/** The zones the picker offers, east to west. The server accepts any IANA name. */
export const CANADIAN_TIME_ZONES: readonly { value: string; label: string }[] = [
  { value: 'America/St_Johns', label: "Newfoundland (St. John's)" },
  { value: 'America/Halifax', label: 'Atlantic (Halifax)' },
  { value: 'America/Toronto', label: 'Eastern (Toronto)' },
  { value: 'America/Winnipeg', label: 'Central (Winnipeg)' },
  { value: 'America/Regina', label: 'Saskatchewan (Regina)' },
  { value: 'America/Edmonton', label: 'Mountain (Edmonton)' },
  { value: 'America/Vancouver', label: 'Pacific (Vancouver)' },
]

/** True for an IANA zone name this runtime knows ('America/Vancouver', 'UTC'). */
export function isTimeZone(value: unknown): value is string {
  // Offsets ('+05:00') also format, but they are not zone names and have no DST.
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return false
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** The zone as it is saved. Throws, with a message meant for the form, when it is not one. */
export function parseTimeZone(value: unknown): string {
  if (!isTimeZone(value)) throw new Error('Choose a valid time zone')
  return value
}

/** A stored zone, or the default when the row has none or one this runtime does not know. */
export function timeZoneOrDefault(value: unknown): string {
  return isTimeZone(value) ? value : DEFAULT_TIME_ZONE
}

/** Minutes `date` is ahead of UTC on the zone's wall clock (−300 for Toronto in winter). */
export function zoneOffsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
  return Math.round((wall - date.getTime()) / 60_000)
}
