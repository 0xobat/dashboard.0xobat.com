import { addMonths, daysInMonth } from '@/lib/finance/budget'
import { dayInZone } from '@/lib/finance/weekly-allowance'

/** The periods Reports cash flow offers. Pure, pinned by tests/unit/zone-today.spec.ts. */
export type Period = 'this' | 'last' | '3m' | '6m' | 'ytd'

/**
 * Inclusive `YYYY-MM-DD` bounds, with today's date read in the user's
 * time zone. "3 months"
 * and "6 months" are the complete months before this one, so their figures do
 * not move day to day.
 */
export function periodRange(
  period: Period,
  now: Date,
  timeZone: string
): { from: string; to: string } {
  const today = dayInZone(now, timeZone)
  const month = today.slice(0, 7)
  const last = addMonths(month, -1)
  const lastDay = `${last}-${daysInMonth(last)}`
  switch (period) {
    case 'this':
      return { from: `${month}-01`, to: today }
    case 'last':
      return { from: `${last}-01`, to: lastDay }
    case '3m':
      return { from: `${addMonths(month, -3)}-01`, to: lastDay }
    case '6m':
      return { from: `${addMonths(month, -6)}-01`, to: lastDay }
    case 'ytd':
      return { from: `${month.slice(0, 4)}-01-01`, to: today }
  }
}
