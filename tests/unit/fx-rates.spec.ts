import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import { stubPrisma } from './stub-prisma'
import {
  fetchObservations,
  fxStatus,
  getExchangeRates,
  loadFx,
  monthRows,
  resetFxAttempts,
  topUpFxRates,
} from '../../lib/finance/fx-rates'
import { rateToBase } from '../../lib/finance/currency'
import { getNetWorthHistory, listTransactions } from '../../lib/finance/queries'
import { readMonthClose } from '../../lib/finance/month-close-load'

/** Bank of Canada rates per month. The HTTP call and the tables are stand-ins; rates are made up. */

const NOW = new Date('2026-12-26T13:00:00Z')

type Row = { currency: string; month: string; rate: unknown; rateDate: Date; fetchedAt: Date }

function useFxTable(rows: Row[], currencies = ['USD']) {
  const table = (value: Record<string, unknown>) => ({ configurable: true, value })
  stubPrisma({
    account: table({ findMany: async () => currencies.map((currency) => ({ currency })) }),
    fxRate: table({
      findMany: async () => [...rows].sort((a, b) => a.month.localeCompare(b.month)),
      upsert: async (args: { create: Row; update: Partial<Row> }) => {
        const hit = rows.find(
          (r) => r.currency === args.create.currency && r.month === args.create.month
        )
        if (hit) Object.assign(hit, args.update)
        else rows.push({ ...args.create })
      },
    }),
    $transaction: {
      configurable: true,
      value: async (writes: Promise<unknown>[]) => Promise.all(writes),
    },
  })
  return rows
}

/** The Valet response shape, as https://www.bankofcanada.ca/valet returns it. */
const valet = (series: string, days: Record<string, string>) => ({
  terms: { url: 'https://www.bankofcanada.ca/terms/' },
  seriesDetail: { [series]: { label: 'USD/CAD' } },
  observations: Object.entries(days).map(([d, v]) => ({ d, [series]: { v } })),
})

const calls: string[] = []
function useBank(body: unknown, status = 200) {
  calls.length = 0
  globalThis.fetch = (async (url: string | URL) => {
    calls.push(String(url))
    if (body instanceof Error) throw body
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
}

const row = (month: string, rate: number, rateDate: string, fetchedAt = NOW): Row => ({
  currency: 'USD',
  month,
  rate: new Prisma.Decimal(rate),
  rateDate: new Date(`${rateDate}T00:00:00Z`),
  fetchedAt,
})

// These specs replace fetch and tables on the one shared client, so they take turns.
test.describe.configure({ mode: 'default' })

const realFetch = globalThis.fetch
const realError = console.error
test.beforeEach(() => {
  resetFxAttempts()
  console.error = () => {}
})
test.afterEach(() => {
  globalThis.fetch = realFetch
  console.error = realError
})

test('each month keeps its last business day', () => {
  expect(
    monthRows([
      { day: '2026-10-30', rate: 1.4 },
      { day: '2026-11-27', rate: 1.42 },
      { day: '2026-11-30', rate: 1.43 },
      { day: '2026-12-24', rate: 1.44 },
    ])
  ).toEqual([
    { month: '2026-10', rate: 1.4, rateDate: '2026-10-30' },
    { month: '2026-11', rate: 1.43, rateDate: '2026-11-30' },
    { month: '2026-12', rate: 1.44, rateDate: '2026-12-24' },
  ])
})

test('a response without usable rates is refused, not stored', async () => {
  useBank({ message: 'error page' })
  await expect(fetchObservations('USD', '2026-12-01')).rejects.toThrow(/no USD rates/)
  useBank(valet('FXUSDCAD', { '2026-12-24': 'n/a', '2026-12-23': '0' }))
  await expect(fetchObservations('USD', '2026-12-01')).rejects.toThrow(/no USD rates/)
  useBank({ message: 'Series not found' }, 404)
  await expect(fetchObservations('USD', '2026-12-01')).rejects.toThrow(/404/)

  const rows = useFxTable([])
  useBank({ result: 'error' })
  expect(await topUpFxRates(NOW)).toMatchObject({ updated: [], failed: ['USD'] })
  expect(rows).toEqual([])
})

test('a new currency is backfilled, then topped up from its latest stored month', async () => {
  const rows = useFxTable([])
  useBank(valet('FXUSDCAD', { '2026-11-30': '1.4275', '2026-12-24': '1.4339' }))
  expect(await topUpFxRates(NOW)).toMatchObject({ updated: ['USD'], failed: [] })
  expect(calls).toEqual([
    'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?start_date=2017-01-01',
  ])
  expect(rows.map((r) => [r.month, Number(r.rate)])).toEqual([
    ['2026-11', 1.4275],
    ['2026-12', 1.4339],
  ])

  // In January the same request also settles December at its last business day.
  useBank(valet('FXUSDCAD', { '2026-12-31': '1.4400', '2027-01-04': '1.4500' }))
  await topUpFxRates(new Date('2027-01-05T13:00:00Z'))
  expect(calls[0]).toContain('start_date=2026-12-01')
  expect(rows.map((r) => [r.month, Number(r.rate)])).toEqual([
    ['2026-11', 1.4275],
    ['2026-12', 1.44],
    ['2027-01', 1.45],
  ])
})

test('one currency failing does not stop another, and nothing throws', async () => {
  useFxTable([], ['EUR', 'USD'])
  globalThis.fetch = (async (url: string | URL) => {
    if (String(url).includes('FXEURCAD')) throw new Error('offline')
    return new Response(JSON.stringify(valet('FXUSDCAD', { '2026-12-24': '1.4339' })))
  }) as typeof fetch
  expect(await topUpFxRates(NOW)).toMatchObject({ updated: ['USD'], failed: ['EUR'] })
})

test('with the service down, the last stored rate is used and reported stale', async () => {
  const old = new Date('2026-12-11T13:00:00Z')
  useFxTable([row('2026-11', 1.4275, '2026-11-30', old), row('2026-12', 1.4378, '2026-12-10', old)])
  useBank(new Error('offline'))
  const { rates, status } = await loadFx(NOW)
  expect(rateToBase(rates, 'USD')).toBe(1.4378)
  expect(rateToBase(rates, 'USD', '2026-11')).toBe(1.4275)
  expect(status).toEqual([{ currency: 'USD', rateDate: '2026-12-10', stale: true }])
  expect(calls).toHaveLength(1)
  // Every loader asks for rates: a service that is down is not asked each time.
  await loadFx(NOW)
  expect(calls).toHaveLength(1)
})

test('no stored rate and no service means no rate, never a made-up one', async () => {
  useFxTable([])
  useBank(new Error('offline'))
  const { rates, status } = await loadFx(NOW)
  expect(rateToBase(rates, 'USD')).toBeNull()
  expect(status).toEqual([{ currency: 'USD', rateDate: null, stale: true }])
  expect(readFileSync('lib/finance/currency.ts', 'utf8')).not.toContain('1.39')
})

test('fresh rates are read from the table without calling the service', async () => {
  useFxTable([row('2026-12', 1.4339, '2026-12-24')])
  useBank(new Error('should not be called'))
  expect(rateToBase(await getExchangeRates(NOW), 'USD')).toBe(1.4339)
  expect(calls).toHaveLength(0)
})

test('the first read of a new month settles the month that just ended', async () => {
  // Fetched Nov 30 in the morning, before that day's rate was published.
  const rows = useFxTable([row('2026-11', 1.42, '2026-11-27', new Date('2026-11-30T13:00:00Z'))])
  useBank(valet('FXUSDCAD', { '2026-11-27': '1.42', '2026-11-30': '1.43' }))
  await loadFx(new Date('2026-12-01T05:30:00Z'))
  expect(Number(rows[0]!.rate)).toBe(1.43)
})

test('an account in CAD only needs no rates at all', async () => {
  useFxTable([], [])
  useBank(new Error('should not be called'))
  expect(await loadFx(NOW)).toEqual({ rates: {}, status: [] })
  expect(calls).toHaveLength(0)
})

test('a long weekend is not stale; two missed days are', () => {
  const at = (fetchedAt: string) =>
    fxStatus([row('2026-12', 1.4, '2026-12-24', new Date(fetchedAt))], ['USD'], NOW)[0]!.stale
  expect(at('2026-12-25T13:00:00Z')).toBe(false)
  expect(at('2026-12-23T13:00:00Z')).toBe(true)
})

test('net worth history values each month end at that month rate', async () => {
  const fresh = new Date()
  useFxTable([row('2026-10', 1.4, '2026-10-30', fresh), row('2026-11', 1.45, '2026-11-30', fresh)])
  const account = { type: 'CASH', currency: 'USD', closedAt: null }
  const snap = (month: string) => ({
    accountId: 'us',
    month,
    balance: new Prisma.Decimal(20000),
    account,
  })
  const db = { nWSnapshot: { findMany: async () => [snap('2026-10'), snap('2026-11')] } }
  const history = await getNetWorthHistory('u1', undefined, db as never)
  expect(history.map((h) => [h.month, h.total])).toEqual([
    ['2026-11', 29000],
    ['2026-10', 28000],
  ])
})

test('a balance carried into a month-end uses the rate of that month', async () => {
  const fresh = new Date()
  useFxTable([row('2026-10', 1.4, '2026-10-30', fresh), row('2026-11', 1.45, '2026-11-30', fresh)])
  const snap = (accountId: string, currency: string, month: string, balance: number) => ({
    accountId,
    month,
    balance: new Prisma.Decimal(balance),
    account: { type: 'CASH', currency, isActive: true, closedAt: null },
  })
  const rows = [snap('us', 'USD', '2026-10', 20000), snap('chq', 'CAD', '2026-11', 100)]
  const db = { nWSnapshot: { findMany: async () => rows } }
  // Even when the history asked for stops before the month the balance is from.
  const [november] = await getNetWorthHistory('u1', 1, db as never)
  expect(november).toMatchObject({
    month: '2026-11',
    total: 100,
    carried: [{ baseBalance: 29000, account: { type: 'CASH' } }],
  })
})

test('a month without its exchange rate cannot be marked reviewed', async () => {
  const fresh = new Date()
  const rows = useFxTable([row('2026-10', 1.4, '2026-10-30', fresh)])
  const db = {
    monthlyReview: { findUnique: async () => null },
    settings: { findUnique: async () => null },
    plaidItem: { findMany: async () => [] },
    account: {
      findMany: async () => [
        {
          id: 'us',
          name: 'US chequing',
          type: 'CASH',
          currency: 'USD',
          isActive: true,
          closedAt: null,
          createdAt: new Date('2025-01-01T00:00:00Z'),
          plaidAccounts: [],
        },
      ],
    },
    nWSnapshot: {
      findMany: async () => [
        { accountId: 'us', balance: new Prisma.Decimal(100), notes: null, updatedAt: NOW },
      ],
    },
    accountBalanceDay: { findMany: async () => [] },
  }
  const blocked = await readMonthClose(db as never, 'u1', '2026-11', NOW)
  expect(blocked.blockers).toEqual([{ kind: 'rate-missing', id: 'USD', name: 'USD' }])

  rows.push(row('2026-11', 1.43, '2026-11-30', fresh))
  expect((await readMonthClose(db as never, 'u1', '2026-11', NOW)).blockers).toEqual([])
})

test('the daily sync tops the rates up, and marking a review asks for them first', () => {
  expect(readFileSync('app/api/cron/sync/route.ts', 'utf8')).toMatch(/await topUpFxRates\(\)/)
  const review = readFileSync('lib/finance/review.ts', 'utf8')
  const fn = review.slice(review.indexOf('export async function markReviewed'))
  expect(fn.indexOf('await loadFx()')).toBeGreaterThan(-1)
  expect(fn.indexOf('await loadFx()')).toBeLessThan(fn.indexOf('withMonthBalanceLock('))
})

test('listed transactions carry their CAD value at their own month rate', async () => {
  const fresh = new Date()
  useFxTable([row('2026-10', 1.4, '2026-10-30', fresh), row('2026-11', 1.45, '2026-11-30', fresh)])
  stubPrisma({
    account: {
      configurable: true,
      value: { findMany: async () => [{ id: 'us', currency: 'USD' }] },
    },
    transaction: {
      configurable: true,
      value: {
        findMany: async () =>
          ['2026-11-03', '2026-10-05'].map((day) => ({
            id: day,
            accountId: 'us',
            date: new Date(`${day}T00:00:00Z`),
            amount: new Prisma.Decimal(-1000),
          })),
      },
    },
  })
  const rows = await listTransactions('u1')
  expect(rows.map((t) => [Number(t.amount), t.baseAmount])).toEqual([
    [-1000, -1450],
    [-1000, -1400],
  ])
})

test('a missing rate asks for no balance: only an account without one gets the box', () => {
  const steps = readFileSync('components/review/review-steps.tsx', 'utf8')
  expect(steps).toMatch(/b\.kind === 'manual-missing' \? \(\s*<ManualBalanceBox/)
})

test('the Accounts screen and the review say when rates are stale', () => {
  for (const file of [
    'components/finance/net-worth-tracker.tsx',
    'components/review/review-steps.tsx',
  ]) {
    expect(readFileSync(file, 'utf8'), file).toContain('<ExchangeRateNotice')
  }
})
