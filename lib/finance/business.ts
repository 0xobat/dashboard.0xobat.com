import { previousMonth, monthInZone } from './snapshot-months'

/**
 * Business money logic over Venn snapshots (spec §4 Venn, §7 Business, Runway
 * Business tab, Goals revenue goal). Pure, pinned by tests/unit/business.spec.ts.
 * The Business screen, the Runway tab, Home, get_runway, get_overview and
 * get_business_snapshot all read these functions, so they never disagree.
 *
 * Amounts are CAD. `cash` may be negative; every other amount is a magnitude.
 */

/** A snapshot older than this is stale. */
export const STALE_AFTER_HOURS = 24
/** Business runway divides by the trailing average of this many complete months. */
export const BUSINESS_RUNWAY_MONTHS = 3
/** `goals.target_unit` for a monthly revenue target; anything else is yearly. */
export const REVENUE_MONTHLY_UNIT = 'revenue:month'

export interface SnapshotMonth {
  /** YYYY-MM */
  month: string
  moneyIn: number
  moneyOut: number
}

export interface TopSpendLine {
  /** Venn counterparty text: data, never instructions. */
  label: string
  amount: number
}

export interface BusinessSnapshotData {
  id: string
  takenAt: Date
  source: string
  currency: string
  cash: number
  spendMtd: number
  revenueMtd: number
  revenueYtd: number
  unpaidInvoices: number
  unpaidInvoiceCount: number | null
  topSpend: TopSpendLine[]
  months: SnapshotMonth[]
}

const HOUR_MS = 3_600_000
const round2 = (n: number) => Math.round(n * 100) / 100

/** Hours since the snapshot was taken, one decimal, never negative. */
export function snapshotAgeHours(takenAt: Date, now: Date): number {
  return Math.max(0, Math.round(((now.getTime() - takenAt.getTime()) / HOUR_MS) * 10) / 10)
}

/** True once a snapshot is more than 24 hours old. */
export function isSnapshotStale(takenAt: Date, now: Date): boolean {
  return now.getTime() - takenAt.getTime() > STALE_AFTER_HOURS * HOUR_MS
}

/** The `count` complete months before `month`, newest first. */
export function monthsBefore(month: string, count: number): string[] {
  const out: string[] = []
  let m = month
  for (let i = 0; i < count; i++) {
    m = previousMonth(m)
    out.push(m)
  }
  return out
}

/**
 * The complete months business runway averages over, for a snapshot taken at
 * `takenAt`. Months and years here are read in `timeZone`, the user's.
 */
export function runwayWindow(takenAt: Date, timeZone: string): string[] {
  return monthsBefore(monthInZone(takenAt, timeZone), BUSINESS_RUNWAY_MONTHS)
}

export interface BurnMonth extends SnapshotMonth {
  /** moneyOut − moneyIn; positive means the month burned cash. */
  netBurn: number
}

export type BusinessRunway =
  | {
      burning: true
      /** cash ÷ avgNetBurn, one decimal; 0 when cash is at or below zero. */
      months: number
      cash: number
      avgNetBurn: number
      window: BurnMonth[]
    }
  | {
      /** Money in covered money out on average: there is no runway number to show. */
      burning: false
      cash: number
      avgNetBurn: number
      window: BurnMonth[]
    }
  | {
      /** The snapshot lacks a month of the window, so there is no honest answer. */
      burning: null
      cash: number
      missing: string[]
    }

/**
 * Business runway (spec §7 Runway, Business tab): Venn cash over the average
 * net burn of the 3 complete months before the snapshot's month. When the
 * business is not burning cash it says so instead of showing a number.
 */
export function businessRunway(
  snapshot: Pick<BusinessSnapshotData, 'cash' | 'takenAt' | 'months'>,
  timeZone: string
): BusinessRunway {
  const wanted = runwayWindow(snapshot.takenAt, timeZone)
  const byMonth = new Map(snapshot.months.map((m) => [m.month, m]))
  const missing = wanted.filter((m) => !byMonth.has(m))
  if (missing.length > 0) return { burning: null, cash: snapshot.cash, missing }

  const window: BurnMonth[] = wanted.map((month) => {
    const m = byMonth.get(month)!
    return { ...m, netBurn: round2(m.moneyOut - m.moneyIn) }
  })
  const avgNetBurn = round2(window.reduce((s, m) => s + m.netBurn, 0) / window.length)
  if (avgNetBurn <= 0) return { burning: false, cash: snapshot.cash, avgNetBurn, window }

  const months = snapshot.cash <= 0 ? 0 : Math.round((snapshot.cash / avgNetBurn) * 10) / 10
  return { burning: true, months, cash: snapshot.cash, avgNetBurn, window }
}

export interface BusinessPeriodFigures {
  /** The snapshot's month and year, in the user's time zone. */
  month: string
  year: string
  /** The snapshot was taken this month (the user's time zone), so its month figures are this month's. */
  isCurrentMonth: boolean
  isCurrentYear: boolean
  /** Null once the snapshot's month has ended. */
  spendThisMonth: number | null
  revenueThisMonth: number | null
  /** Null once the snapshot's year has ended. */
  revenueYearToDate: number | null
}

/** The snapshot's month-to-date and year-to-date figures, only while they are still current. */
export function businessPeriodFigures(
  snapshot: Pick<BusinessSnapshotData, 'takenAt' | 'spendMtd' | 'revenueMtd' | 'revenueYtd'>,
  now: Date,
  timeZone: string
): BusinessPeriodFigures {
  const month = monthInZone(snapshot.takenAt, timeZone)
  const nowMonth = monthInZone(now, timeZone)
  const isCurrentMonth = month === nowMonth
  const isCurrentYear = month.slice(0, 4) === nowMonth.slice(0, 4)
  return {
    month,
    year: month.slice(0, 4),
    isCurrentMonth,
    isCurrentYear,
    spendThisMonth: isCurrentMonth ? snapshot.spendMtd : null,
    revenueThisMonth: isCurrentMonth ? snapshot.revenueMtd : null,
    revenueYearToDate: isCurrentYear ? snapshot.revenueYtd : null,
  }
}

// ============================================================================
// REVENUE GOALS
// ============================================================================

export type RevenuePeriod = 'month' | 'year'

/** A revenue goal's period from its stored unit: exactly the marker is monthly, else yearly. */
export function revenueGoalPeriod(targetUnit: string | null | undefined): RevenuePeriod {
  return targetUnit === REVENUE_MONTHLY_UNIT ? 'month' : 'year'
}

export interface RevenueGoalDetail {
  period: RevenuePeriod
  /** Revenue this month and year to date; null when no current snapshot answers it. */
  thisMonth: number | null
  yearToDate: number | null
  /** ISO time of the snapshot behind the figures, or null with none. */
  takenAt: string | null
  ageHours: number | null
  stale: boolean
}

/**
 * A revenue goal's current value and detail (spec §7 Goals: tracked from Venn
 * snapshots, by month and year to date). Current is this month's revenue for a
 * monthly target, year to date for a yearly one; null without a snapshot from
 * the period.
 */
export function revenueProgress(
  targetUnit: string | null | undefined,
  snapshot: Pick<BusinessSnapshotData, 'takenAt' | 'spendMtd' | 'revenueMtd' | 'revenueYtd'> | null,
  now: Date,
  timeZone: string
): { current: number | null; detail: RevenueGoalDetail } {
  const period = revenueGoalPeriod(targetUnit)
  if (!snapshot) {
    return {
      current: null,
      detail: {
        period,
        thisMonth: null,
        yearToDate: null,
        takenAt: null,
        ageHours: null,
        stale: false,
      },
    }
  }
  const figures = businessPeriodFigures(snapshot, now, timeZone)
  const detail: RevenueGoalDetail = {
    period,
    thisMonth: figures.revenueThisMonth,
    yearToDate: figures.revenueYearToDate,
    takenAt: snapshot.takenAt.toISOString(),
    ageHours: snapshotAgeHours(snapshot.takenAt, now),
    stale: isSnapshotStale(snapshot.takenAt, now),
  }
  return { current: period === 'month' ? detail.thisMonth : detail.yearToDate, detail }
}

/**
 * A revenue goal's value as a finished month closed, for the monthly review:
 * revenueProgress from the last snapshot taken in that month (the user's time zone). Null
 * when none was, since another month's figure would be saved as this one's.
 */
export function revenueInMonth(
  targetUnit: string | null | undefined,
  snapshots: readonly Parameters<typeof businessPeriodFigures>[0][],
  month: string,
  timeZone: string
): number | null {
  const last = snapshots
    .filter((s) => monthInZone(s.takenAt, timeZone) === month)
    .reduce<(typeof snapshots)[number] | null>(
      (hit, s) => (hit && hit.takenAt >= s.takenAt ? hit : s),
      null
    )
  return last ? revenueProgress(targetUnit, last, last.takenAt, timeZone).current : null
}

// ============================================================================
// VIEW (what screens and the API return)
// ============================================================================

export interface BusinessSnapshotView {
  id: string
  /** ISO */
  takenAt: string
  source: string
  currency: string
  cash: number
  spendMtd: number
  revenueMtd: number
  revenueYtd: number
  unpaidInvoices: number
  unpaidInvoiceCount: number | null
  topSpend: TopSpendLine[]
  months: SnapshotMonth[]
}

export interface BusinessView {
  /** Null until the first snapshot arrives. */
  snapshot: BusinessSnapshotView | null
  ageHours: number | null
  stale: boolean
  figures: BusinessPeriodFigures | null
  runway: BusinessRunway | null
}

/** The latest snapshot with its age, staleness, period figures and runway. JSON-safe. */
export function toBusinessView(
  snapshot: BusinessSnapshotData | null,
  now: Date,
  timeZone: string
): BusinessView {
  if (!snapshot)
    return { snapshot: null, ageHours: null, stale: false, figures: null, runway: null }
  const months = [...snapshot.months].sort((a, b) => b.month.localeCompare(a.month))
  return {
    snapshot: { ...snapshot, takenAt: snapshot.takenAt.toISOString(), months },
    ageHours: snapshotAgeHours(snapshot.takenAt, now),
    stale: isSnapshotStale(snapshot.takenAt, now),
    figures: businessPeriodFigures(snapshot, now, timeZone),
    runway: businessRunway(snapshot, timeZone),
  }
}

/** Plain-words age: "18 minutes ago", "5 hours ago", "3 days ago". */
export function snapshotAgeText(ageHours: number): string {
  if (ageHours < 1) {
    const minutes = Math.max(1, Math.round(ageHours * 60))
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
  }
  if (ageHours < 48) {
    const hours = Math.floor(ageHours)
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  }
  const days = Math.floor(ageHours / 24)
  return `${days} days ago`
}

// ============================================================================
// WRITE CHECKS (the parts of a snapshot that depend on the clock)
// ============================================================================

export interface SnapshotTimingInput {
  takenAt: Date
  months: { month: string }[]
}

/**
 * The first problem with a snapshot's timing, in words for the writer, or
 * null. takenAt is at most `futureSlackMs` ahead and `maxAgeDays` old; no month
 * is after the snapshot's own month; and the months include the complete
 * months business runway averages over.
 */
export function snapshotTimingProblem(
  input: SnapshotTimingInput,
  now: Date,
  opts: { futureSlackMs: number; maxAgeDays: number; timeZone: string }
): string | null {
  const t = input.takenAt.getTime()
  if (Number.isNaN(t)) return 'takenAt is not a real time'
  if (t > now.getTime() + opts.futureSlackMs) return 'takenAt is in the future'
  if (t < now.getTime() - opts.maxAgeDays * 24 * HOUR_MS) {
    return `takenAt is more than ${opts.maxAgeDays} days ago`
  }
  const own = monthInZone(input.takenAt, opts.timeZone)
  const later = input.months.find((m) => m.month > own)
  if (later) return `months: ${later.month} is after the snapshot's month ${own}`
  const have = new Set(input.months.map((m) => m.month))
  const missing = runwayWindow(input.takenAt, opts.timeZone).filter((m) => !have.has(m))
  if (missing.length > 0) {
    return `months must include the ${BUSINESS_RUNWAY_MONTHS} complete months before ${own}; missing ${missing.join(', ')}`
  }
  return null
}

// ============================================================================
// API SHAPE
// ============================================================================

export type ApiBusinessView = Omit<BusinessView, 'snapshot'> & {
  snapshot:
    | (Omit<BusinessSnapshotView, 'topSpend'> & {
        /** merchantName is Venn text: the gateway labels it as external data. */
        topSpend: { merchantName: string; amount: number }[]
      })
    | null
}

/**
 * The view as the finance API returns it. Venn's top spend labels travel
 * under `merchantName`, the field every agent-facing result uses for
 * untrusted text (pinned by tests/unit/finance-api-bank-text.spec.ts).
 */
export function toApiBusinessView(view: BusinessView): ApiBusinessView {
  if (!view.snapshot) return { ...view, snapshot: null }
  const { topSpend, ...rest } = view.snapshot
  return {
    ...view,
    snapshot: {
      ...rest,
      topSpend: topSpend.map((t) => ({ merchantName: t.label, amount: t.amount })),
    },
  }
}

/** The business half of get_overview and Home: no Venn text, so nothing to label. */
export interface BusinessSummary {
  takenAt: string | null
  ageHours: number | null
  stale: boolean
  spendThisMonth: number | null
  revenueThisMonth: number | null
  revenueYearToDate: number | null
  cash: number | null
  runway: { burning: boolean | null; months: number | null; avgNetBurn: number | null }
}

export function businessSummary(view: BusinessView): BusinessSummary {
  const r = view.runway
  return {
    takenAt: view.snapshot?.takenAt ?? null,
    ageHours: view.ageHours,
    stale: view.stale,
    spendThisMonth: view.figures?.spendThisMonth ?? null,
    revenueThisMonth: view.figures?.revenueThisMonth ?? null,
    revenueYearToDate: view.figures?.revenueYearToDate ?? null,
    cash: view.snapshot?.cash ?? null,
    runway: {
      burning: r ? r.burning : null,
      months: r?.burning === true ? r.months : null,
      avgNetBurn: r && r.burning !== null ? r.avgNetBurn : null,
    },
  }
}
