import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import {
  closeBlockers,
  overlayCloseWrites,
  closeNote,
  isHandCorrection,
  MonthCloseBlockedError,
  monthEndBalance,
  monthEndInstant,
  planCloseBalances,
  type CloseAccountInput,
} from '../../lib/finance/month-close'
import { closeBalanceNote, markBlockers } from '../../lib/finance/month-close-view'

const TORONTO = 'America/Toronto'

test('the daily row on the month end is used', () => {
  expect(
    monthEndBalance({
      current: 999,
      month: '2026-11',
      dailyRows: [
        { day: '2026-11-28', balance: 10 },
        { day: '2026-11-30', balance: 20 },
        { day: '2026-12-03', balance: 30 },
      ],
    })
  ).toEqual({ balance: 20, method: 'daily', fromDay: '2026-11-30' })
})

test('two rows equally far from the month end: the earlier one wins', () => {
  const rows = [
    { day: '2026-12-01', balance: 200 },
    { day: '2026-11-29', balance: 100 },
  ]
  expect(monthEndBalance({ current: 0, month: '2026-11', dailyRows: rows })).toEqual({
    balance: 100,
    method: 'daily',
    fromDay: '2026-11-29',
  })
})

test('a row after the month end counts when it is nearest', () => {
  expect(
    monthEndBalance({
      current: 0,
      month: '2026-11',
      dailyRows: [
        { day: '2026-11-25', balance: 1 },
        { day: '2026-12-01', balance: 2 },
      ],
    })
  ).toEqual({ balance: 2, method: 'daily', fromDay: '2026-12-01' })
})

test('a credit card row is the amount owed and passes through as stored', () => {
  expect(
    monthEndBalance({
      current: 50,
      month: '2026-11',
      dailyRows: [{ day: '2026-11-30', balance: 120 }],
    })
  ).toEqual({ balance: 120, method: 'daily', fromDay: '2026-11-30' })
})

test('only rows within 7 days of the month end count', () => {
  // Nov 30 + 7 = Dec 7 counts; Nov 23 is 7 days before and counts too.
  expect(
    monthEndBalance({
      current: 5,
      month: '2026-11',
      dailyRows: [{ day: '2026-12-07', balance: 7 }],
    })
  ).toEqual({ balance: 7, method: 'daily', fromDay: '2026-12-07' })
  expect(
    monthEndBalance({
      current: 5,
      month: '2026-11',
      dailyRows: [{ day: '2026-11-23', balance: 7 }],
    })
  ).toEqual({ balance: 7, method: 'daily', fromDay: '2026-11-23' })
  expect(
    monthEndBalance({
      current: 5,
      month: '2026-11',
      dailyRows: [
        { day: '2026-11-22', balance: 7 },
        { day: '2026-12-08', balance: 8 },
      ],
    })
  ).toEqual({ balance: 5, method: 'latest' })
})

test('an investment with no daily row near month end falls back to the latest balance', () => {
  // The feature shipped mid-December: the first row is Dec 15, far from Nov 30.
  expect(
    monthEndBalance({
      current: 15234.567,
      month: '2026-11',
      dailyRows: [{ day: '2026-12-15', balance: 15000 }],
    })
  ).toEqual({ balance: 15234.57, method: 'latest' })
  expect(monthEndBalance({ current: 42, month: '2026-11', dailyRows: [] })).toEqual({
    balance: 42,
    method: 'latest',
  })
})

test('month ends follow the calendar, leap years included', () => {
  expect(
    monthEndBalance({
      current: 0,
      month: '2028-02',
      dailyRows: [
        { day: '2028-02-28', balance: 1 },
        { day: '2028-03-01', balance: 3 },
        { day: '2028-02-29', balance: 2 },
      ],
    })
  ).toEqual({ balance: 2, method: 'daily', fromDay: '2028-02-29' })
  expect(
    monthEndBalance({
      current: 0,
      month: '2026-12',
      dailyRows: [{ day: '2027-01-01', balance: 4 }],
    })
  ).toEqual({ balance: 4, method: 'daily', fromDay: '2027-01-01' })
})

test('balances are rounded to cents', () => {
  expect(
    monthEndBalance({
      current: 0,
      month: '2026-11',
      dailyRows: [{ day: '2026-11-30', balance: 0.1 + 0.2 }],
    }).balance
  ).toBe(0.3)
})

// ============================================================================
// READINESS
// ============================================================================

test('the month ends at midnight in Toronto', () => {
  // November: EST, UTC-5. July: EDT, UTC-4.
  expect(monthEndInstant('2026-11', TORONTO).toISOString()).toBe('2026-12-01T05:00:00.000Z')
  expect(monthEndInstant('2026-06', TORONTO).toISOString()).toBe('2026-07-01T04:00:00.000Z')
  expect(monthEndInstant('2026-12', TORONTO).toISOString()).toBe('2027-01-01T05:00:00.000Z')
})

const novEnd = monthEndInstant('2026-11', TORONTO)
const minutes = (n: number) => new Date(novEnd.getTime() + n * 60_000)

test('a connection synced after the month ended does not block', () => {
  expect(
    closeBlockers(
      [{ id: 'i1', institutionName: 'Tangerine', status: 'ACTIVE', lastSyncedAt: minutes(1) }],
      [],
      novEnd
    )
  ).toEqual([])
  expect(
    closeBlockers(
      [{ id: 'i1', institutionName: 'Tangerine', status: 'ACTIVE', lastSyncedAt: novEnd }],
      [],
      novEnd
    )
  ).toEqual([])
})

test('a connection last synced a minute before the month ended blocks', () => {
  expect(
    closeBlockers(
      [{ id: 'i1', institutionName: 'Tangerine', status: 'ACTIVE', lastSyncedAt: minutes(-1) }],
      [],
      novEnd
    )
  ).toEqual([{ kind: 'not-synced', id: 'i1', name: 'Tangerine' }])
  expect(
    closeBlockers(
      [{ id: 'i2', institutionName: null, status: 'ACTIVE', lastSyncedAt: null }],
      [],
      novEnd
    )
  ).toEqual([{ kind: 'not-synced', id: 'i2', name: 'Bank' }])
})

test('a connection that needs reconnecting blocks even when freshly synced', () => {
  expect(
    closeBlockers(
      [
        {
          id: 'i1',
          institutionName: 'Wealthsimple',
          status: 'REAUTH_REQUIRED',
          lastSyncedAt: minutes(60),
        },
        { id: 'i2', institutionName: 'RBC', status: 'ERROR', lastSyncedAt: minutes(-60) },
      ],
      [],
      novEnd
    )
  ).toEqual([
    { kind: 'reconnect', id: 'i1', name: 'Wealthsimple' },
    { kind: 'reconnect', id: 'i2', name: 'RBC' },
  ])
})

test('a manual account with no value blocks; one with a value does not', () => {
  expect(
    closeBlockers(
      [],
      [
        { accountId: 'a1', name: 'House', hasValue: true },
        { accountId: 'a2', name: 'Crypto wallet', hasValue: false },
      ],
      novEnd
    )
  ).toEqual([{ kind: 'manual-missing', id: 'a2', name: 'Crypto wallet' }])
})

test('blockers list connections first, then accounts', () => {
  const out = closeBlockers(
    [
      { id: 'i1', institutionName: 'A', status: 'ACTIVE', lastSyncedAt: minutes(-5) },
      { id: 'i2', institutionName: 'B', status: 'REAUTH_REQUIRED', lastSyncedAt: null },
    ],
    [{ accountId: 'a1', name: 'House', hasValue: false }],
    novEnd
  )
  expect(out.map((b) => b.kind)).toEqual(['reconnect', 'not-synced', 'manual-missing'])
})

// ============================================================================
// CLOSE BALANCES
// ============================================================================

const account = (over: Partial<CloseAccountInput>): CloseAccountInput => ({
  accountId: 'a1',
  name: 'Chequing',
  linked: true,
  current: 100,
  latestDay: '2026-12-09',
  balanceAt: new Date('2026-12-09T15:00:00Z'),
  dailyRows: [],
  saved: null,
  savedByHand: false,
  ...over,
})

test('a linked account closes from its daily row and is written', () => {
  const out = planCloseBalances({
    month: '2026-11',
    currentMonth: '2026-12',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [account({ dailyRows: [{ day: '2026-12-01', balance: 80 }], saved: 75 })],
  })
  expect(out.balances).toEqual([
    {
      accountId: 'a1',
      name: 'Chequing',
      balance: 80,
      method: 'daily',
      fromDay: '2026-12-01',
      manual: false,
    },
  ])
  expect(out.writes).toEqual([
    { accountId: 'a1', balance: 80, notes: 'Month close: Plaid balance on 2026-12-01' },
  ])
  expect(out.needsValue).toEqual([])
})

test('the month that just ended falls back to the latest balance and says so', () => {
  const out = planCloseBalances({
    month: '2026-11',
    currentMonth: '2026-12',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [account({ current: 15234.567 })],
  })
  expect(out.balances[0]).toMatchObject({
    balance: 15234.57,
    method: 'latest',
    fromDay: '2026-12-09',
  })
  expect(out.writes[0]!.notes).toBe('Month close: latest Plaid balance, 2026-12-09')
})

test('an older month never takes the latest balance: saved snapshot, else a blocker', () => {
  const out = planCloseBalances({
    month: '2026-09',
    currentMonth: '2026-12',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [
      account({ accountId: 'a1', saved: 50 }),
      account({ accountId: 'a2', name: 'Visa', saved: null }),
    ],
  })
  expect(out.balances).toEqual([
    { accountId: 'a1', name: 'Chequing', balance: 50, method: 'saved', manual: false },
  ])
  expect(out.writes).toEqual([])
  expect(out.needsValue).toEqual([{ accountId: 'a2', name: 'Visa', hasValue: false }])
})

test('an older month still uses a daily row near its end', () => {
  const out = planCloseBalances({
    month: '2027-01',
    currentMonth: '2027-04',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [account({ dailyRows: [{ day: '2027-01-31', balance: 9 }], saved: 8 })],
  })
  expect(out.balances[0]).toMatchObject({ balance: 9, method: 'daily' })
  expect(out.writes).toHaveLength(1)
})

test('a linked account with no Plaid balance keeps its saved snapshot', () => {
  const out = planCloseBalances({
    month: '2026-11',
    currentMonth: '2026-12',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [account({ current: null, saved: 40 }), account({ accountId: 'a2', current: null })],
  })
  expect(out.balances).toEqual([
    { accountId: 'a1', name: 'Chequing', balance: 40, method: 'saved', manual: false },
  ])
  expect(out.needsValue).toEqual([{ accountId: 'a2', name: 'Chequing', hasValue: false }])
})

test('manual accounts show their saved snapshot and are never written', () => {
  const out = planCloseBalances({
    month: '2026-11',
    currentMonth: '2026-12',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [
      account({ accountId: 'm1', name: 'House', linked: false, current: null, saved: 500000 }),
      account({ accountId: 'm2', name: 'Wallet', linked: false, current: null, saved: null }),
    ],
  })
  expect(out.balances).toEqual([
    { accountId: 'm1', name: 'House', balance: 500000, method: 'saved', manual: true },
  ])
  expect(out.writes).toEqual([])
  expect(out.needsValue).toEqual([{ accountId: 'm2', name: 'Wallet', hasValue: false }])
})

test('a reviewed month shows its saved balances, writes nothing and asks for nothing', () => {
  const out = planCloseBalances({
    month: '2026-11',
    currentMonth: '2026-12',
    reviewed: true,
    timeZone: TORONTO,
    accounts: [
      account({ dailyRows: [{ day: '2026-11-30', balance: 80 }], saved: 75 }),
      account({ accountId: 'm2', name: 'Wallet', linked: false, current: null, saved: null }),
    ],
  })
  expect(out.balances).toEqual([
    { accountId: 'a1', name: 'Chequing', balance: 75, method: 'saved', manual: false },
  ])
  expect(out.writes).toEqual([])
  expect(out.needsValue).toEqual([])
})

test('a hand correction to a linked account is kept and not written over', () => {
  const out = planCloseBalances({
    month: '2026-11',
    currentMonth: '2026-12',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [
      account({ dailyRows: [{ day: '2026-11-30', balance: 80 }], saved: 82, savedByHand: true }),
    ],
  })
  expect(out.balances).toEqual([
    { accountId: 'a1', name: 'Chequing', balance: 82, method: 'saved', manual: false },
  ])
  expect(out.writes).toEqual([])
  expect(out.stale).toEqual([])
})

test('a snapshot is a hand correction only when typed after the month ended', () => {
  const end = monthEndInstant('2026-11', TORONTO)
  const after = new Date('2026-12-03T12:00:00Z')
  const during = new Date('2026-11-15T12:00:00Z')
  expect(isHandCorrection({ notes: null, updatedAt: after }, end)).toBe(true)
  expect(isHandCorrection({ notes: 'confirmed sheet', updatedAt: after }, end)).toBe(true)
  // Saved mid-month (the editor's Plaid pre-fill): not a month-end figure.
  expect(isHandCorrection({ notes: null, updatedAt: during }, end)).toBe(false)
  // Written by a close or the Plaid auto-fill.
  expect(
    isHandCorrection({ notes: 'Month close: Plaid balance on 2026-11-30', updatedAt: after }, end)
  ).toBe(false)
  expect(isHandCorrection({ notes: 'Auto-populated from Plaid', updatedAt: after }, end)).toBe(
    false
  )
})

test('a latest balance fetched before the month ended is stale, not used', () => {
  const out = planCloseBalances({
    month: '2026-11',
    currentMonth: '2026-12',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [
      account({ balanceAt: new Date('2026-11-28T15:00:00Z'), latestDay: '2026-11-28' }),
      account({ accountId: 'a2', balanceAt: null, saved: 60 }),
    ],
  })
  expect(out.stale).toEqual(['a1', 'a2'])
  expect(out.writes).toEqual([])
  expect(out.needsValue).toEqual([])
  expect(out.balances).toEqual([
    { accountId: 'a2', name: 'Chequing', balance: 60, method: 'saved', manual: false },
  ])
})

test('a daily row near the month end is used even when balances later went stale', () => {
  const out = planCloseBalances({
    month: '2026-11',
    currentMonth: '2026-12',
    reviewed: false,
    timeZone: TORONTO,
    accounts: [
      account({
        balanceAt: new Date('2026-11-30T15:00:00Z'),
        dailyRows: [{ day: '2026-11-30', balance: 70 }],
      }),
    ],
  })
  expect(out.stale).toEqual([])
  expect(out.balances[0]).toMatchObject({ balance: 70, method: 'daily' })
})

test('a connection whose balances are stale blocks as not synced', () => {
  const synced = new Date('2026-12-01T12:00:00Z')
  expect(
    closeBlockers(
      [{ id: 'i1', institutionName: 'RBC', status: 'ACTIVE', lastSyncedAt: synced }],
      [],
      monthEndInstant('2026-11', TORONTO),
      new Set(['i1'])
    )
  ).toEqual([{ kind: 'not-synced', id: 'i1', name: 'RBC' }])
})

test('the walkthrough, recalculate and the API preview the close as Mark saves it', () => {
  const src = readFileSync('lib/finance/review.ts', 'utf8')
  const preview = src.slice(src.indexOf('export async function previewFigures'))
  expect(preview.indexOf('readMonthClose(tx,')).toBeGreaterThan(-1)
  expect(preview.indexOf('writeCloseBalances(tx,')).toBeGreaterThan(
    preview.indexOf('readMonthClose(tx,')
  )
  expect(preview.indexOf('computeFigures(userId, month, tx)')).toBeGreaterThan(
    preview.indexOf('writeCloseBalances(tx,')
  )
  const load = src.slice(src.indexOf('export async function loadMonthlyReview'))
  expect(load).toMatch(/previewFigures\(userId, month\)/)
  const action = readFileSync('actions/finance/monthly-review.ts', 'utf8')
  expect(action).toMatch(/return previewFigures\(userId, month\)/)
  expect(action).not.toMatch(/computeFigures/)
})

test('close notes name the method and the day', () => {
  expect(closeNote({ method: 'daily', fromDay: '2026-11-30' })).toBe(
    'Month close: Plaid balance on 2026-11-30'
  )
  expect(closeNote({ method: 'latest', fromDay: '2026-12-09' })).toBe(
    'Month close: latest Plaid balance, 2026-12-09'
  )
})

test('a refused close names every blocker in plain words', () => {
  const err = new MonthCloseBlockedError([
    { kind: 'reconnect', id: 'i1', name: 'Wealthsimple' },
    { kind: 'not-synced', id: 'i2', name: 'RBC' },
    { kind: 'manual-missing', id: 'a1', name: 'House' },
  ])
  expect(err.blockers).toHaveLength(3)
  expect(err.message).toBe(
    'This month cannot close yet. Reconnect Wealthsimple. Sync RBC: it has not synced since the month ended. Enter a month-end balance for House.'
  )
})

test('marking reviewed checks blockers and writes balances before computing figures', () => {
  const src = readFileSync('lib/finance/review.ts', 'utf8')
  const fn = src.slice(src.indexOf('export async function markReviewed'))
  const lock = fn.indexOf('withMonthBalanceLock(')
  const read = fn.indexOf('readMonthClose(tx,')
  const refuse = fn.indexOf('throw new MonthCloseBlockedError(')
  const write = fn.indexOf('writeCloseBalances(tx,')
  const compute = fn.indexOf('computeFigures(userId, month, tx)')
  expect(lock).toBeGreaterThan(-1)
  expect(read).toBeGreaterThan(lock)
  expect(refuse).toBeGreaterThan(read)
  expect(write).toBeGreaterThan(refuse)
  expect(compute).toBeGreaterThan(write)
})

test('mark_month_reviewed answers a blocked close with CLOSE_BLOCKED and the list', () => {
  const route = readFileSync('app/api/finance/reviews/[month]/reviewed/route.ts', 'utf8')
  expect(route).toMatch(/instanceof MonthCloseBlockedError/)
  expect(route).toMatch(/code: 'CLOSE_BLOCKED'/)
  expect(route).toMatch(/blockers: error\.blockers/)
  expect(readFileSync('lib/finance/api-handler.ts', 'utf8')).toMatch(/CLOSE_BLOCKED: 409/)
})

// ----------------------------------------------------------------------------
// Balances step (Task 4)
// ----------------------------------------------------------------------------

test('each balance on the Balances step says where it came from', () => {
  const base = { accountId: 'a', name: 'A', balance: 1, manual: false }
  expect(closeBalanceNote({ ...base, method: 'daily', fromDay: '2026-12-01' })).toBe(
    'Balance on Dec 1'
  )
  expect(closeBalanceNote({ ...base, method: 'latest', fromDay: '2026-12-09' })).toBe(
    'Latest balance, Dec 9'
  )
  expect(closeBalanceNote({ ...base, method: 'saved' })).toBe('Saved balance')
  expect(closeBalanceNote({ ...base, method: 'saved', manual: true })).toBe('Entered by hand')
})

test('blockers stop the Mark button unless a reviewed month keeps its saved figures', () => {
  const blockers = [{ kind: 'reconnect' as const, id: 'i1', name: 'Bank' }]
  // Not reviewed yet: the close runs, so blockers apply.
  expect(markBlockers(blockers, { reviewed: false, saved: false, recalculate: false })).toEqual(
    blockers
  )
  // Reviewed with saved figures and no recalculation: Save review keeps them.
  expect(markBlockers(blockers, { reviewed: true, saved: true, recalculate: false })).toEqual([])
  // Recalculating a reviewed month runs the close again.
  expect(markBlockers(blockers, { reviewed: true, saved: true, recalculate: true })).toEqual(
    blockers
  )
})

test('the walkthrough opens on Balances and the Mark action reports blockers instead of throwing', () => {
  const walkthrough = readFileSync('components/review/review-walkthrough.tsx', 'utf8')
  const titles = walkthrough.slice(walkthrough.indexOf('const STEP_TITLES'))
  expect(titles).toMatch(/^const STEP_TITLES = \[\s*'Balances',/)
  const action = readFileSync('actions/finance/monthly-review.ts', 'utf8')
  expect(action).toMatch(/instanceof MonthCloseBlockedError/)
  expect(action).toMatch(/export async function getMonthClose/)
})

test('a reviewed month is not blocked by its connections', () => {
  const items = [
    {
      id: 'i1',
      institutionName: 'Wealthsimple',
      status: 'REAUTH_REQUIRED',
      lastSyncedAt: minutes(-60),
    },
    { id: 'i2', institutionName: 'Tangerine', status: 'ACTIVE', lastSyncedAt: minutes(-1) },
  ]
  expect(closeBlockers(items, [], novEnd, new Set(['i2']), true)).toEqual([])
  expect(closeBlockers(items, [], novEnd, new Set(['i2'])).map((b) => b.kind)).toEqual([
    'reconnect',
    'not-synced',
  ])
})

test('the preview lays the close over the month without touching other months', () => {
  type Row = { accountId: string; month: string; balance: number; notes: string | null }
  const rows: Row[] = [
    { accountId: 'a', month: '2026-11', balance: 10, notes: null },
    { accountId: 'a', month: '2026-10', balance: 5, notes: null },
    { accountId: 'b', month: '2026-11', balance: 7, notes: 'hand' },
  ]
  const writes = [
    { accountId: 'a', balance: 12.5, notes: 'Month close: balance on 2026-11-30' },
    { accountId: 'c', balance: 3, notes: 'Month close: balance on 2026-12-01' },
    { accountId: 'gone', balance: 1, notes: 'Month close: balance on 2026-12-01' },
  ]
  const out = overlayCloseWrites(
    rows,
    writes,
    '2026-11',
    (r, w) => ({ ...r, balance: w.balance, notes: w.notes }),
    (w) =>
      w.accountId === 'gone'
        ? null
        : { accountId: w.accountId, month: '2026-11', balance: w.balance, notes: w.notes }
  )
  expect(out).toEqual([
    {
      accountId: 'a',
      month: '2026-11',
      balance: 12.5,
      notes: 'Month close: balance on 2026-11-30',
    },
    { accountId: 'a', month: '2026-10', balance: 5, notes: null },
    { accountId: 'b', month: '2026-11', balance: 7, notes: 'hand' },
    { accountId: 'c', month: '2026-11', balance: 3, notes: 'Month close: balance on 2026-12-01' },
  ])
  expect(
    overlayCloseWrites(
      rows,
      [],
      '2026-11',
      () => rows[0]!,
      () => null
    )
  ).toBe(rows)
})

test('the review preview reads without writing or locking', () => {
  const src = readFileSync('lib/finance/review.ts', 'utf8')
  const fn = src.slice(
    src.indexOf('export async function previewFigures'),
    src.indexOf('export async function loadMonthlyReview')
  )
  expect(fn).not.toMatch(/withMonthBalanceLock|writeCloseBalances|upsert/)
})

test('the preview reader is typed, not cast, so a new snapshot read fails to compile', () => {
  const src = readFileSync('lib/finance/review.ts', 'utf8')
  expect(src).not.toMatch(/as unknown as SnapshotReader/)
})
