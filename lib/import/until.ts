import type { ExportFolder } from './sources'

/**
 * `--until YYYY-MM-DD`: the last day the export files own. Rows dated after it
 * are dropped and every account's cutover is capped at it, so Plaid owns every
 * day after it for every linked account (one common end date
 * instead of each file's own last date).
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/u

/** Validates the option. Undefined means no end date (each file's own last date). */
export function parseUntil(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const time = DATE.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN
  const ok = !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
  if (!ok) throw new Error(`--until must be a date as YYYY-MM-DD, got "${value}"`)
  return value
}

/**
 * The folder with every row dated after `until` dropped: staged sources,
 * Monarch rows, Amex periods and Wealthsimple files (a statement month that
 * starts after it goes entirely). The CIBC statements and the full chequing
 * CSV are left alone; reconciliation checks the files themselves.
 */
export function applyUntil(folder: ExportFolder, until: string | undefined): ExportFolder {
  if (!until) return folder
  const keep = <T extends { date: string }>(rows: readonly T[]) =>
    rows.filter((r) => r.date <= until)
  const month = until.slice(0, 7)
  return {
    ...folder,
    sources: folder.sources.map((s) => ({ ...s, rows: keep(s.rows) })),
    monarchRows: keep(folder.monarchRows),
    amexPeriods: folder.amexPeriods.map((p) => ({ ...p, rows: keep(p.rows) })),
    wealthsimpleFiles: folder.wealthsimpleFiles
      .filter((f) => f.month <= month)
      .map((f) => ({ ...f, rows: keep(f.rows) })),
  }
}

/** Caps each account's cutover at `until`. */
export function capCutovers(
  cutover: ReadonlyMap<string, string>,
  until: string | undefined
): Map<string, string> {
  return new Map(
    [...cutover].map(([id, date]) => [id, until && date > until ? until : date] as const)
  )
}

/**
 * The last month the completeness check can expect income for: the month of
 * `lastDate` when it is that month's last day, else the month before.
 */
export function lastFullMonth(lastDate: string): string {
  const [y, m, d] = lastDate.split('-').map(Number) as [number, number, number]
  const monthEnd = new Date(Date.UTC(y, m, 0)).getUTCDate()
  if (d === monthEnd) return lastDate.slice(0, 7)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}
