/**
 * Strict YYYY-MM-DD check. `new Date('2026-02-30')` rolls over to March 2
 * instead of failing, so the parsed day is compared back with the string: only
 * a day that exists on the calendar passes. Pinned by tests/unit/calendar-day.spec.ts.
 */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export function isCalendarDay(value: string): boolean {
  if (!DAY_RE.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
}
