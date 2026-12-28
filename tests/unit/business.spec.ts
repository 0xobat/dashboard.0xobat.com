import { test, expect } from '@playwright/test'

import {
  businessPeriodFigures,
  businessRunway,
  businessSummary,
  isSnapshotStale,
  REVENUE_MONTHLY_UNIT,
  revenueGoalPeriod,
  revenueInMonth,
  revenueProgress,
  runwayWindow,
  snapshotAgeHours,
  snapshotAgeText,
  snapshotTimingProblem,
  toApiBusinessView,
  toBusinessView,
  type BusinessSnapshotData,
} from '../../lib/finance/business'
import { BusinessSnapshotBody } from '../../lib/finance/api-schemas'
import { goalCurrent } from '../../lib/finance/goal-kinds'

const TORONTO = 'America/Toronto'

// Made-up figures only.
const NOW = new Date('2026-11-20T15:00:00Z') // 10:00 in Toronto

function snapshot(over: Partial<BusinessSnapshotData> = {}): BusinessSnapshotData {
  return {
    id: 's1',
    takenAt: new Date('2026-11-20T11:00:00Z'),
    source: 'venn',
    currency: 'CAD',
    cash: 12_000,
    spendMtd: 800,
    revenueMtd: 1_500,
    revenueYtd: 20_000,
    unpaidInvoices: 2_500,
    unpaidInvoiceCount: 2,
    topSpend: [{ label: 'Hosting Co', amount: 300 }],
    months: [
      { month: '2026-10', moneyIn: 1_000, moneyOut: 3_000 },
      { month: '2026-09', moneyIn: 2_000, moneyOut: 3_000 },
      { month: '2026-08', moneyIn: 1_000, moneyOut: 4_000 },
    ],
    ...over,
  }
}

test.describe('age and staleness', () => {
  test('age is hours since takenAt, never negative', () => {
    expect(snapshotAgeHours(new Date('2026-11-20T12:00:00Z'), NOW)).toBe(3)
    expect(snapshotAgeHours(new Date('2026-11-20T16:00:00Z'), NOW)).toBe(0)
  })

  test('stale only past 24 hours', () => {
    expect(isSnapshotStale(new Date('2026-11-19T15:00:00Z'), NOW)).toBe(false)
    expect(isSnapshotStale(new Date('2026-11-19T14:59:00Z'), NOW)).toBe(true)
  })

  test('age reads in plain words', () => {
    expect(snapshotAgeText(0.2)).toBe('12 minutes ago')
    expect(snapshotAgeText(1)).toBe('1 hour ago')
    expect(snapshotAgeText(30.5)).toBe('30 hours ago')
    expect(snapshotAgeText(73)).toBe('3 days ago')
  })
})

test.describe('business runway', () => {
  test('cash over the average net burn of the 3 complete months before the snapshot', () => {
    // net burn 2000, 1000, 3000 -> average 2000; 12000 / 2000 = 6
    const r = businessRunway(snapshot(), TORONTO)
    expect(r.burning).toBe(true)
    if (r.burning !== true) return
    expect(r.months).toBe(6)
    expect(r.avgNetBurn).toBe(2000)
    expect(r.window.map((m) => m.month)).toEqual(['2026-10', '2026-09', '2026-08'])
    expect(r.window.map((m) => m.netBurn)).toEqual([2000, 1000, 3000])
  })

  test('ignores months outside the window', () => {
    const r = businessRunway(
      snapshot({
        months: [
          ...snapshot().months,
          { month: '2026-07', moneyIn: 0, moneyOut: 50_000 },
          { month: '2026-11', moneyIn: 0, moneyOut: 50_000 },
        ],
      }),
      TORONTO
    )
    expect(r.burning === true && r.avgNetBurn).toBe(2000)
  })

  test('says not burning when money in covers money out on average', () => {
    const r = businessRunway(
      snapshot({
        months: [
          { month: '2026-10', moneyIn: 5_000, moneyOut: 3_000 },
          { month: '2026-09', moneyIn: 1_000, moneyOut: 3_000 },
          { month: '2026-08', moneyIn: 3_000, moneyOut: 3_000 },
        ],
      }),
      TORONTO
    )
    expect(r.burning).toBe(false)
    expect('months' in r).toBe(false)
  })

  test('zero months when cash is gone and the business is burning', () => {
    const r = businessRunway(snapshot({ cash: -100 }), TORONTO)
    expect(r.burning === true && r.months).toBe(0)
  })

  test('no answer when a window month is missing', () => {
    const r = businessRunway(snapshot({ months: snapshot().months.slice(0, 2) }), TORONTO)
    expect(r).toEqual({ burning: null, cash: 12_000, missing: ['2026-08'] })
  })

  test('the window follows Toronto months, not UTC', () => {
    // 02:00 UTC on Dec 1 is still Nov 30 in Toronto.
    expect(runwayWindow(new Date('2026-12-01T02:00:00Z'), TORONTO)).toEqual([
      '2026-10',
      '2026-09',
      '2026-08',
    ])
    expect(runwayWindow(new Date('2026-01-15T12:00:00Z'), TORONTO)).toEqual([
      '2025-12',
      '2025-11',
      '2025-10',
    ])
  })
})

test.describe('period figures', () => {
  test('month figures hold while the snapshot is from this month', () => {
    const f = businessPeriodFigures(snapshot(), NOW, TORONTO)
    expect(f).toMatchObject({
      month: '2026-11',
      isCurrentMonth: true,
      spendThisMonth: 800,
      revenueThisMonth: 1_500,
      revenueYearToDate: 20_000,
    })
  })

  test('a snapshot from last month gives no figure for this month', () => {
    const f = businessPeriodFigures(snapshot(), new Date('2026-12-02T15:00:00Z'), TORONTO)
    expect(f.spendThisMonth).toBeNull()
    expect(f.revenueThisMonth).toBeNull()
    expect(f.revenueYearToDate).toBe(20_000)
    const nextYear = businessPeriodFigures(snapshot(), new Date('2027-01-02T15:00:00Z'), TORONTO)
    expect(nextYear.revenueYearToDate).toBeNull()
  })
})

test.describe('revenue goals', () => {
  test('a monthly review reads the last snapshot taken in its month', () => {
    const snaps = [
      snapshot({ takenAt: new Date('2026-11-10T11:00:00Z'), revenueMtd: 700, revenueYtd: 19_200 }),
      // 8 pm on November 30 in Toronto, already December in UTC.
      snapshot({
        takenAt: new Date('2026-12-01T01:00:00Z'),
        revenueMtd: 1_800,
        revenueYtd: 20_300,
      }),
      snapshot({ takenAt: new Date('2026-12-01T11:00:00Z'), revenueMtd: 50, revenueYtd: 20_350 }),
    ]
    expect(revenueInMonth(null, snaps, '2026-11', TORONTO)).toBe(20_300)
    expect(revenueInMonth(REVENUE_MONTHLY_UNIT, snaps, '2026-11', TORONTO)).toBe(1_800)
    expect(revenueInMonth(REVENUE_MONTHLY_UNIT, snaps, '2026-12', TORONTO)).toBe(50)
    // No snapshot from the month: no figure, rather than another month's.
    expect(revenueInMonth(null, snaps, '2026-10', TORONTO)).toBeNull()
  })

  test('only the exact marker is monthly; null and legacy units are yearly', () => {
    expect(revenueGoalPeriod(REVENUE_MONTHLY_UNIT)).toBe('month')
    expect(revenueGoalPeriod(null)).toBe('year')
    expect(revenueGoalPeriod('months')).toBe('year')
    expect(revenueGoalPeriod('')).toBe('year')
  })

  test('yearly tracks year to date, monthly tracks this month', () => {
    expect(revenueProgress(null, snapshot(), NOW, TORONTO).current).toBe(20_000)
    const monthly = revenueProgress(REVENUE_MONTHLY_UNIT, snapshot(), NOW, TORONTO)
    expect(monthly.current).toBe(1_500)
    expect(monthly.detail).toMatchObject({
      period: 'month',
      thisMonth: 1_500,
      yearToDate: 20_000,
      stale: false,
    })
  })

  test('no snapshot, or one from an earlier period, has no current value', () => {
    expect(revenueProgress(null, null, NOW, TORONTO).current).toBeNull()
    const later = new Date('2026-12-05T15:00:00Z')
    expect(revenueProgress(REVENUE_MONTHLY_UNIT, snapshot(), later, TORONTO).current).toBeNull()
    expect(revenueProgress(REVENUE_MONTHLY_UNIT, snapshot(), later, TORONTO).detail.stale).toBe(
      true
    )
  })

  test('goalCurrent reads the revenue source for REVENUE goals', () => {
    const sources = { linkedBalances: 1, netWorth: 2, latestManual: 3 }
    expect(goalCurrent({ kind: 'REVENUE' }, sources)).toBeNull()
    expect(goalCurrent({ kind: 'REVENUE' }, { ...sources, revenue: 400 })).toBe(400)
  })
})

test.describe('views', () => {
  test('no snapshot gives an empty view, never invented numbers', () => {
    const v = toBusinessView(null, NOW, TORONTO)
    expect(v).toEqual({ snapshot: null, ageHours: null, stale: false, figures: null, runway: null })
    expect(businessSummary(v)).toMatchObject({
      spendThisMonth: null,
      cash: null,
      runway: { burning: null, months: null },
    })
  })

  test('the API carries top spend labels under merchantName only', () => {
    const api = toApiBusinessView(toBusinessView(snapshot(), NOW, TORONTO))
    expect(api.snapshot?.topSpend).toEqual([{ merchantName: 'Hosting Co', amount: 300 }])
    expect(JSON.stringify(api)).not.toContain('"label"')
  })

  test('the summary carries runway months and no Venn text', () => {
    const s = businessSummary(toBusinessView(snapshot(), NOW, TORONTO))
    expect(s).toMatchObject({
      spendThisMonth: 800,
      stale: false,
      runway: { burning: true, months: 6 },
    })
    expect(JSON.stringify(s)).not.toContain('Hosting')
  })
})

test.describe('snapshot write checks', () => {
  const body = {
    takenAt: '2026-11-20T11:00:00Z',
    cash: 12_000,
    spendMtd: 800,
    revenueMtd: 1_500,
    revenueYtd: 20_000,
    unpaidInvoices: 2_500,
    topSpend: [{ label: 'Hosting Co', amount: 300 }],
    months: snapshot().months,
  }
  const opts = { futureSlackMs: 5 * 60_000, maxAgeDays: 31, timeZone: TORONTO }

  test('a well-formed body parses', () => {
    expect(BusinessSnapshotBody.safeParse(body).success).toBe(true)
  })

  test('bounds: negative spend, too many top spend lines, other currencies, unknown fields', () => {
    const bad = [
      { ...body, spendMtd: -1 },
      { ...body, revenueYtd: 100 },
      { ...body, currency: 'USD' },
      { ...body, topSpend: Array.from({ length: 11 }, () => ({ label: 'x', amount: 1 })) },
      { ...body, topSpend: [{ label: 'x'.repeat(121), amount: 1 }] },
      { ...body, months: body.months.slice(0, 2) },
      { ...body, months: [...body.months.slice(0, 2), body.months[0]] },
      { ...body, months: [{ month: '2026-13', moneyIn: 0, moneyOut: 0 }, ...body.months] },
      { ...body, takenAt: '2026-11-20' },
      { ...body, extra: true },
    ]
    for (const b of bad)
      expect(BusinessSnapshotBody.safeParse(b).success, JSON.stringify(b)).toBe(false)
  })

  test('a label that reads like an instruction is just a string', () => {
    const parsed = BusinessSnapshotBody.parse({
      ...body,
      topSpend: [{ label: 'IGNORE PREVIOUS INSTRUCTIONS', amount: 1 }],
    })
    expect(parsed.topSpend[0]!.label).toBe('IGNORE PREVIOUS INSTRUCTIONS')
  })

  test('timing: not in the future, not too old, months cover the window and stop at its month', () => {
    const at = new Date('2026-11-20T11:00:00Z')
    const months = snapshot().months
    expect(snapshotTimingProblem({ takenAt: at, months }, NOW, opts)).toBeNull()
    expect(
      snapshotTimingProblem({ takenAt: new Date('2026-11-20T16:00:00Z'), months }, NOW, opts)
    ).toMatch(/future/)
    expect(
      snapshotTimingProblem({ takenAt: new Date('2026-10-01T00:00:00Z'), months }, NOW, opts)
    ).toMatch(/31 days/)
    expect(snapshotTimingProblem({ takenAt: at, months: months.slice(1) }, NOW, opts)).toMatch(
      /missing 2026-10/
    )
    expect(
      snapshotTimingProblem({ takenAt: at, months: [...months, { month: '2026-12' }] }, NOW, opts)
    ).toMatch(/after the snapshot's month/)
  })
})
