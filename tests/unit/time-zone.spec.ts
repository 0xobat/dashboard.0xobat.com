import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import { formatSnapshotTime } from '../../components/business/snapshot-time'
import { ProfileSettings } from '../../components/settings/profile-settings'
import { paceFor } from '../../lib/finance/budget'
import { businessPeriodFigures, revenueInMonth } from '../../lib/finance/business'
import { paceDay } from '../../lib/finance/goal-kinds'
import { computeGoalProgress } from '../../lib/finance/goal-progress'
import { monthEndInstant } from '../../lib/finance/month-close'
import { parseProfilePatch } from '../../lib/finance/profile'
import { periodRange } from '../../lib/finance/report-period'
import { lastFinishedMonth } from '../../lib/finance/review'
import { completeMonthsBefore } from '../../lib/finance/runway'
import { monthInZone } from '../../lib/finance/snapshot-months'
import {
  CANADIAN_TIME_ZONES,
  DEFAULT_TIME_ZONE,
  isTimeZone,
  parseTimeZone,
  timeZoneOrDefault,
} from '../../lib/finance/time-zone'
import { readSettings, readTimeZone, writeSettings } from '../../lib/finance/user-settings'
import { dayInZone } from '../../lib/finance/weekly-allowance'
import { dailyBalanceRows } from '../../lib/plaid/balances'
import { fakeTables } from './helpers/fake-tables'
import { renderHtml, testClient } from './helpers/render'

// Made-up rows in memory: nothing connects.

const TORONTO = 'America/Toronto'
const VANCOUVER = 'America/Vancouver'

// 1:30 am on January 1 in Toronto, 10:30 pm on December 31 in Vancouver.
const NEW_YEAR = new Date('2027-01-01T06:30:00Z')

test('a time zone is a real IANA name, and nothing else is one', () => {
  for (const good of [TORONTO, VANCOUVER, 'America/St_Johns', 'Europe/London', 'UTC']) {
    expect(isTimeZone(good), good).toBe(true)
  }
  for (const bad of ['', ' ', 'Toronto', 'America/Nowhere', 'EST5', '+05:00', 7, null, undefined]) {
    expect(isTimeZone(bad), String(bad)).toBe(false)
  }
  expect(parseTimeZone(VANCOUVER)).toBe(VANCOUVER)
  expect(() => parseTimeZone('America/Nowhere')).toThrow('Choose a valid time zone')
  expect(timeZoneOrDefault(VANCOUVER)).toBe(VANCOUVER)
  expect(timeZoneOrDefault('America/Nowhere')).toBe(DEFAULT_TIME_ZONE)
  expect(timeZoneOrDefault(undefined)).toBe(DEFAULT_TIME_ZONE)
})

test('the picker lists the Canadian zones, each a real one, Toronto the default', () => {
  expect(DEFAULT_TIME_ZONE).toBe(TORONTO)
  expect(CANADIAN_TIME_ZONES.map((z) => z.value)).toEqual([
    'America/St_Johns',
    'America/Halifax',
    'America/Toronto',
    'America/Winnipeg',
    'America/Regina',
    'America/Edmonton',
    'America/Vancouver',
  ])
  for (const z of CANADIAN_TIME_ZONES) expect(isTimeZone(z.value), z.value).toBe(true)
})

test('a profile change keeps a good zone and refuses a bad one', () => {
  expect(parseProfilePatch({ timeZone: VANCOUVER })).toEqual({ timeZone: VANCOUVER })
  // Any IANA name is accepted, not only the ones the picker lists.
  expect(parseProfilePatch({ timeZone: 'Europe/London' })).toEqual({ timeZone: 'Europe/London' })
  for (const bad of ['Vancouver', 'America/Nowhere', '', null, 8]) {
    expect(() => parseProfilePatch({ timeZone: bad })).toThrow('Choose a valid time zone')
  }
  // A bad zone refuses the whole change, so nothing else in it is saved.
  expect(() => parseProfilePatch({ displayName: 'Sam', timeZone: 'nope' })).toThrow()
})

test('the same instant is a different day, month and year in Vancouver than in Toronto', () => {
  expect(dayInZone(NEW_YEAR, TORONTO)).toBe('2027-01-01')
  expect(dayInZone(NEW_YEAR, VANCOUVER)).toBe('2026-12-31')
  expect(monthInZone(NEW_YEAR, TORONTO)).toBe('2027-01')
  expect(monthInZone(NEW_YEAR, VANCOUVER)).toBe('2026-12')
})

test('the calculations follow the zone they are given', () => {
  // Reports: "this month" is still December in Vancouver.
  expect(periodRange('this', NEW_YEAR, TORONTO)).toEqual({ from: '2027-01-01', to: '2027-01-01' })
  expect(periodRange('this', NEW_YEAR, VANCOUVER)).toEqual({
    from: '2026-12-01',
    to: '2026-12-31',
  })
  // Runway and savings rate: December is complete only where the year has turned.
  expect(completeMonthsBefore(NEW_YEAR, 2, TORONTO)).toEqual(['2026-12', '2026-11'])
  expect(completeMonthsBefore(NEW_YEAR, 2, VANCOUVER)).toEqual(['2026-11', '2026-10'])
  // Budget pace: December has a pace only where it is still December.
  const pace = (timeZone: string) =>
    paceFor({ budget: 3100, spent: 0, today: NEW_YEAR, month: '2026-12', timeZone }).expected
  expect(pace(TORONTO)).toBeNull()
  expect(pace(VANCOUVER)).toBe(3100)
  // Goals: a December 31 target is over in Toronto, and has the evening left in Vancouver.
  const goal = {
    targetValue: 1000,
    targetDate: new Date('2026-12-31T00:00:00Z'),
    status: 'NOT_STARTED' as const,
  }
  expect(computeGoalProgress(goal, 800, NEW_YEAR, TORONTO).isOverdue).toBe(true)
  expect(computeGoalProgress(goal, 800, NEW_YEAR, VANCOUVER).isOverdue).toBe(false)
  expect(paceDay(NEW_YEAR, TORONTO).toISOString()).toBe('2027-01-01T00:00:00.000Z')
  expect(paceDay(NEW_YEAR, VANCOUVER).toISOString()).toBe('2026-12-31T00:00:00.000Z')
})

// Exact offsets outside Toronto are checked on 2024, which is settled history.
// Provinces are dropping clock changes (British Columbia in 2026), so a later
// year's offset depends on how new the runtime's zone data is.
test('a month ends at midnight in the zone, three hours later in Vancouver', () => {
  expect(monthEndInstant('2026-12', TORONTO).toISOString()).toBe('2027-01-01T05:00:00.000Z')
  expect(monthEndInstant('2024-12', VANCOUVER).toISOString()).toBe('2025-01-01T08:00:00.000Z')
  // Summer time, and a zone on the half hour.
  expect(monthEndInstant('2024-06', VANCOUVER).toISOString()).toBe('2024-07-01T07:00:00.000Z')
  expect(monthEndInstant('2024-12', 'America/St_Johns').toISOString()).toBe(
    '2025-01-01T03:30:00.000Z'
  )
  // Saskatchewan keeps one offset all year.
  expect(monthEndInstant('2026-06', 'America/Regina').toISOString()).toBe(
    '2026-07-01T06:00:00.000Z'
  )
})

test('a daily balance is saved under the day in its owner’s zone', () => {
  const zones: Record<string, string> = { east: TORONTO, west: VANCOUVER }
  const rows = dailyBalanceRows(
    [
      { accountId: 'east', accountType: 'CASH', plaidType: 'depository', current: 10 },
      { accountId: 'west', accountType: 'CASH', plaidType: 'depository', current: 20 },
    ],
    NEW_YEAR,
    (accountId) => zones[accountId]!
  )
  expect(rows).toEqual([
    { accountId: 'east', day: '2027-01-01', balance: 10 },
    { accountId: 'west', day: '2026-12-31', balance: 20 },
  ])
})

test('a business snapshot belongs to the month it was taken in, in the zone', () => {
  const snapshot = { takenAt: NEW_YEAR, spendMtd: 5, revenueMtd: 70, revenueYtd: 900 }
  expect(businessPeriodFigures(snapshot, NEW_YEAR, TORONTO).month).toBe('2027-01')
  expect(businessPeriodFigures(snapshot, NEW_YEAR, VANCOUVER).month).toBe('2026-12')
  expect(revenueInMonth(null, [snapshot], '2026-12', VANCOUVER)).toBe(900)
  expect(revenueInMonth(null, [snapshot], '2026-12', TORONTO)).toBeNull()
  expect(formatSnapshotTime(NEW_YEAR.toISOString(), TORONTO)).toMatch(/^Jan\.? 1, 1:30/)
  expect(formatSnapshotTime(NEW_YEAR.toISOString(), VANCOUVER)).toMatch(/^Dec\.? 31, 1[01]:30/)
})

test('the last finished month is one behind this month in the zone', () => {
  // Whatever today is, Kiritimati (UTC+14) is never behind Pago Pago (UTC−11).
  const ahead = lastFinishedMonth('Pacific/Kiritimati')
  const behind = lastFinishedMonth('Pacific/Pago_Pago')
  expect(ahead >= behind).toBe(true)
  expect(lastFinishedMonth(TORONTO)).toMatch(/^\d{4}-\d{2}$/)
})

const d = (v: number) => new Prisma.Decimal(v)
const settingsRow = (over: Record<string, unknown> = {}) => ({
  userId: 'u1',
  minRunwayMonths: d(6),
  minChequingMonths: d(1),
  requireZeroCredit: true,
  chequingAccountId: null,
  staleDays: 3,
  businessEnabled: false,
  displayName: null,
  timeZone: VANCOUVER,
  ...over,
})

test('each user reads their own zone; no row, or a zone this runtime does not know, reads Toronto', async () => {
  fakeTables({
    settings: [settingsRow(), settingsRow({ userId: 'u3', timeZone: 'America/Nowhere' })],
  })
  expect((await readSettings('u1')).timeZone).toBe(VANCOUVER)
  expect(await readTimeZone('u1')).toBe(VANCOUVER)
  expect((await readSettings('u2')).timeZone).toBe(TORONTO)
  expect(await readTimeZone('u2')).toBe(TORONTO)
  expect(await readTimeZone('u3')).toBe(TORONTO)
})

test('saving a zone goes through the audited profile write', async () => {
  const { auditLog, settings } = fakeTables({ settings: [settingsRow({ timeZone: TORONTO })] })
  await writeSettings('u1', parseProfilePatch({ timeZone: VANCOUVER }), 'update_profile')
  expect(settings[0]).toMatchObject({ timeZone: VANCOUVER, displayName: null })
  expect(await readTimeZone('u1')).toBe(VANCOUVER)
  expect(auditLog).toHaveLength(1)
  expect(auditLog[0]).toMatchObject({
    actor: 'web',
    tool: 'update_profile',
    entityType: 'settings',
  })
  const action = readFileSync('actions/finance/profile.ts', 'utf8')
  expect(action).toContain('return { displayName, timeZone, businessEnabled }')
})

test('Settings › Profile offers the time zone under the display name', () => {
  const render = (timeZone: string) => {
    const client = testClient()
    client.setQueryData(['profile'], { displayName: null, businessEnabled: false, timeZone })
    return renderHtml(ProfileSettings, {}, { client })
  }
  const html = render(VANCOUVER)
  expect(html.indexOf('Display name')).toBeLessThan(html.indexOf('Time zone'))
  expect(html.indexOf('Time zone')).toBeLessThan(html.indexOf('Modules'))
  expect(html).toMatch(/<option value="America\/Vancouver" selected="">Pacific \(Vancouver\)/)
  expect(html.match(/<option /g)).toHaveLength(CANADIAN_TIME_ZONES.length)
  // A zone saved from outside the list is shown under its own name, not as another one.
  const other = render('Europe/London')
  expect(other).toMatch(/<option value="Europe\/London" selected="">Europe\/London/)
  expect(other.match(/<option /g)).toHaveLength(CANADIAN_TIME_ZONES.length + 1)
})

test('no calculation falls back to a zone of its own', () => {
  // The helpers take the zone; only the settings default and the Bank of Canada's own zone name one.
  for (const file of [
    'lib/finance/snapshot-months.ts',
    'lib/finance/weekly-allowance.ts',
    'lib/finance/month-close.ts',
    'lib/finance/business.ts',
    'lib/plaid/balances.ts',
    'components/business/snapshot-time.tsx',
    'services/mcp/src/tools/write.ts',
    'services/mcp/src/tools/read.ts',
  ]) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/America\/Toronto|Toronto time/)
  }
  expect(readFileSync('lib/finance/snapshot-months.ts', 'utf8')).toContain(
    'monthInZone(date: Date, timeZone: string)'
  )
  expect(readFileSync('lib/finance/weekly-allowance.ts', 'utf8')).toContain(
    'dayInZone(date: Date, timeZone: string)'
  )
})

test('the schema setup has the time zone column, Toronto by default', () => {
  const sql = readFileSync('prisma/migrations/0_init/migration.sql', 'utf8')
  expect(sql).toContain(`"time_zone" TEXT NOT NULL DEFAULT 'America/Toronto'`)
  expect(readFileSync('prisma/schema.prisma', 'utf8')).toContain(
    'timeZone          String   @default("America/Toronto") @map("time_zone")'
  )
})
