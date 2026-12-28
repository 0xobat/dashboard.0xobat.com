import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolveFinanceUserId } from '../../lib/finance/queries'
import { financeErrorResponse } from '../../lib/finance/api-auth'
import { firstReviewMonthFor, listReviewMonthsFor, reviewNoticeFor } from '../../lib/finance/review'
import { plaidConfigured } from '../../lib/plaid/client'
import { assertImportTarget } from '../../lib/import/target-guard'
import { fakeTables, type Row } from './helpers/fake-tables'

// A hub with no Plaid keys and no bank connection is a supported setup: accounts
// added by hand, transactions from CSV files.

const day = (iso: string) => new Date(`${iso}T00:00:00Z`)
const none = [] as Row[]

test.beforeEach(() => {
  delete process.env.MCP_USER_ID
})

test('the finance API finds the one user by their accounts when no bank is connected', async () => {
  fakeTables({ plaidItem: none, account: [{ id: 'a1', userId: 'u1' }] })
  expect(await resolveFinanceUserId()).toBe('u1')
})

test('bank connections win over accounts, and MCP_USER_ID over both', async () => {
  fakeTables({ plaidItem: [{ id: 'i1', userId: 'u1' }], account: [{ id: 'a2', userId: 'u2' }] })
  expect(await resolveFinanceUserId()).toBe('u1')
  process.env.MCP_USER_ID = 'u9'
  expect(await resolveFinanceUserId()).toBe('u9')
})

test('with nothing to go on, the error says what to do', async () => {
  fakeTables({ plaidItem: none, account: none })
  await expect(resolveFinanceUserId()).rejects.toThrow(/add an account, or set MCP_USER_ID/)
})

test('two users with accounts is refused, never guessed', async () => {
  fakeTables({
    plaidItem: none,
    account: [
      { id: 'a1', userId: 'u1' },
      { id: 'a2', userId: 'u2' },
    ],
  })
  await expect(resolveFinanceUserId()).rejects.toThrow(/more than one user has data/)
})

test('plaidConfigured needs both keys', () => {
  const saved = { id: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET }
  process.env.PLAID_CLIENT_ID = ''
  process.env.PLAID_SECRET = 'x'
  expect(plaidConfigured()).toBe(false)
  process.env.PLAID_CLIENT_ID = 'y'
  expect(plaidConfigured()).toBe(true)
  process.env.PLAID_CLIENT_ID = saved.id
  process.env.PLAID_SECRET = saved.secret
})

test('without keys the link-token routes answer 503 with a code, and the button shows a note', () => {
  for (const route of ['create-link-token', 'create-link-token-update']) {
    const src = readFileSync(`app/api/plaid/${route}/route.ts`, 'utf8')
    expect(src, route).toContain("code: 'PLAID_NOT_CONFIGURED'")
    expect(src, route).toContain('status: 503')
  }
  const button = readFileSync('components/finance/plaid-link-button.tsx', 'utf8')
  expect(button).toContain("data?.code === 'PLAID_NOT_CONFIGURED'")
  expect(button).toContain('Bank sync is not set up on this server.')
  expect(button).toContain('href="/settings/import"')
})

test('a user with no data has no months to review and no review notice', async () => {
  fakeTables({ transaction: none, nWSnapshot: none, monthlyReview: none })
  expect(await firstReviewMonthFor('u1')).toBeNull()
  expect(await listReviewMonthsFor('u1')).toEqual([])
  expect(await reviewNoticeFor('u1')).toBeNull()
})

test('the review list starts at the first month with data', async () => {
  const last = new Date()
  last.setUTCDate(1)
  last.setUTCMonth(last.getUTCMonth() - 2)
  const start = last.toISOString().slice(0, 7)
  fakeTables({
    transaction: [{ id: 't1', userId: 'u1', date: day(`${start}-15`) }],
    nWSnapshot: none,
    monthlyReview: none,
  })
  expect(await firstReviewMonthFor('u1')).toBe(start)
  const months = await listReviewMonthsFor('u1')
  expect(months.at(-1)?.month).toBe(start)
  expect(months.length).toBeLessThanOrEqual(3)
})

test('data from before 2025 still starts the list at 2025-01', async () => {
  fakeTables({
    transaction: [{ id: 't1', userId: 'u1', date: day('2023-06-15') }],
    nWSnapshot: none,
    monthlyReview: none,
  })
  expect(await firstReviewMonthFor('u1')).toBe('2025-01')
})

test('a saved month-end balance counts as data, alone or before the first transaction', async () => {
  fakeTables({
    transaction: none,
    nWSnapshot: [{ id: 's1', userId: 'u1', month: '2026-03' }],
    monthlyReview: none,
  })
  expect(await firstReviewMonthFor('u1')).toBe('2026-03')
  fakeTables({
    transaction: [{ id: 't1', userId: 'u1', date: day('2026-05-15') }],
    nWSnapshot: [{ id: 's1', userId: 'u1', month: '2026-03' }],
    monthlyReview: none,
  })
  expect(await firstReviewMonthFor('u1')).toBe('2026-03')
})

test('a staged import opens no review month', async () => {
  fakeTables({
    transaction: [{ id: 't1', userId: 'u1', date: day('2026-02-15'), importBatchId: 'b1' }],
    importBatch: [{ id: 'b1', userId: 'u1', status: 'STAGED' }],
    nWSnapshot: none,
    monthlyReview: none,
  })
  expect(await firstReviewMonthFor('u1')).toBeNull()
})

test('the finance API says how to fix an unresolved user, and nothing else leaks', async () => {
  fakeTables({ plaidItem: none, account: none })
  const error = await resolveFinanceUserId().catch((e: unknown) => e)
  const res = financeErrorResponse('overview', error)
  expect(res.status).toBe(503)
  expect((await res.json()).error).toContain('set MCP_USER_ID')
  const other = financeErrorResponse('overview', new Error('relation "accounts" does not exist'))
  expect(await other.json()).toEqual({ error: 'overview failed', code: 'INTERNAL' })
})

test('a first visit is not told its session expired', () => {
  const src = readFileSync('lib/supabase/middleware.ts', 'utf8')
  expect(src).toContain('const hadSession = request.cookies')
  expect(src).toContain(
    "else if (hadSession) signInUrl.searchParams.set('reason', 'session-expired')"
  )
})

test('an empty DIRECT_URL is called empty, not "not localhost"', () => {
  expect(() =>
    assertImportTarget(
      { IMPORT_TARGET: 'local', DATABASE_URL: 'postgresql://x@127.0.0.1/db', DIRECT_URL: '' },
      []
    )
  ).toThrow('IMPORT_TARGET=local but DIRECT_URL is empty')
})
