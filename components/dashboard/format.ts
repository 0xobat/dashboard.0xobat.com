/** Small display helpers shared by the dashboard widgets. */

const wholeDollars = new Map<string, Intl.NumberFormat>()

/** Absolute amount in whole dollars ("$2,140"). NaN/Infinity render as $0. */
export function formatWhole(value: number, currency = 'CAD'): string {
  let f = wholeDollars.get(currency)
  if (!f) {
    f = new Intl.NumberFormat('en-CA', {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })
    wholeDollars.set(currency, f)
  }
  return f.format(Number.isFinite(value) ? Math.abs(value) : 0)
}

/** Whole dollars with a minus when negative ("−$2,323"). */
export function signedWhole(value: number): string {
  return `${Math.round(value) < 0 ? '−' : ''}${formatWhole(value)}`
}

/** 'YYYY-MM' to a month name ("November"); `short` gives "Nov". */
export function monthName(month: string, style: 'long' | 'short' = 'long'): string {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return month
  return new Date(y, m - 1, 1).toLocaleDateString('en-CA', { month: style })
}

/** 'YYYY-MM' to "Nov 2026". */
export function monthYear(month: string): string {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return month
  return new Date(y, m - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' })
}

/** Finite number or null. */
export function finiteOrNull(n: unknown): number | null {
  // Number(null) and Number('') are 0, which would invent a value.
  if (n === null || n === undefined) return null
  if (typeof n === 'string' && n.trim() === '') return null
  const v = typeof n === 'number' ? n : Number(n)
  return Number.isFinite(v) ? v : null
}

/** A savings rate percent ("24%", "−8%"). */
export function formatRate(rate: number): string {
  return `${rate < 0 ? '−' : ''}${Math.abs(rate).toFixed(0)}%`
}
