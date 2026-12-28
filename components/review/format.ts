/** 'YYYY-MM' to "October 2026" (or "October" with `withYear` false). Read in UTC. */
export function reviewMonthLabel(month: string, withYear = true): string {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return month
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-CA', {
    month: 'long',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  })
}
