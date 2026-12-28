import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { BusinessGate } from '../../components/business/business-gate'
import { NetWorthWidget } from '../../components/dashboard/net-worth-widget'
import { RecentTransactionsWidget } from '../../components/dashboard/recent-transactions-widget'
import { SpendingWidget } from '../../components/dashboard/spending-widget'
import { NetWorthTracker } from '../../components/finance/net-worth-tracker'
import { renderHtml, testClient } from './helpers/render'

/**
 * What a new self-hosted user sees: an empty database, perhaps no Plaid keys,
 * the Business module off. Nothing here connects; every figure is made up.
 */

const summary = (over: Record<string, number> = {}) => ({
  income: 0,
  expense: 0,
  net: 0,
  fixed: 0,
  personal: 0,
  investment: 0,
  uncategorisedIn: 0,
  uncategorisedOut: 0,
  setAside: 0,
  ...over,
})

const manual = (over: Record<string, unknown> = {}) => ({
  id: 'acc-1',
  name: 'Sample chequing',
  type: 'CASH',
  subtype: null,
  institution: null,
  currency: 'CAD',
  baseRate: 1,
  plaidAccounts: [],
  recordedBalance: null,
  ...over,
})

test('the Spending card with no transactions in either month is empty, not $0', () => {
  const client = testClient()
  client.setQueryData(['cashflow-summary', '2026-12'], summary())
  client.setQueryData(['cashflow-summary', '2026-11'], summary())
  const html = renderHtml(SpendingWidget, { month: '2026-12' }, { client })
  expect(html).toContain('No spending recorded yet')
  expect(html).not.toContain('$0')
})

test('the Spending card shows a month with income only as $0 spent', () => {
  const client = testClient()
  client.setQueryData(['cashflow-summary', '2026-12'], summary({ income: 2000, net: 2000 }))
  client.setQueryData(['cashflow-summary', '2026-11'], summary())
  const html = renderHtml(SpendingWidget, { month: '2026-12' }, { client })
  expect(html).not.toContain('No spending recorded yet')
  expect(html).toContain('$0')
})

test('Accounts with accounts but no balance says so and points at month-end balances', () => {
  const client = testClient()
  client.setQueryData(['accounts', undefined], [manual()])
  client.setQueryData(['nw-history', undefined], [])
  client.setQueryData(['plaid-items'], [])
  client.setQueryData(['exchange-rates'], { rates: {}, status: [] })
  const html = renderHtml(NetWorthTracker, {}, { client })
  expect(html).toContain('No balances yet')
  expect(html).toContain('href="#month-end-balances"')
  expect(html).toContain('id="month-end-balances"')
  expect(html).not.toContain('$0.00')
  expect(html).toContain('Sample chequing')
})

test('Accounts with a balance keeps its headline', () => {
  const client = testClient()
  client.setQueryData(['accounts', undefined], [manual({ recordedBalance: 1250 })])
  client.setQueryData(['nw-history', undefined], [])
  client.setQueryData(['plaid-items'], [])
  client.setQueryData(['exchange-rates'], { rates: {}, status: [] })
  const html = renderHtml(NetWorthTracker, {}, { client })
  expect(html).not.toContain('No balances yet')
  expect(html).toContain('$1,250.00')
})

test('the net worth card says when a currency has no exchange rate', () => {
  const client = testClient()
  client.setQueryData(
    ['accounts', undefined],
    [manual({ currency: 'USD', baseRate: null, recordedBalance: 100 })]
  )
  client.setQueryData(['nw-history', 12], [])
  client.setQueryData(['exchange-rates'], {
    rates: {},
    status: [{ currency: 'USD', rateDate: null, stale: true }],
  })
  const html = renderHtml(NetWorthWidget, {}, { client })
  expect(html).toContain('No exchange rate for USD yet')
})

test('empty dashboard cards name both ways to bring data in, not only a bank link', () => {
  const client = testClient()
  client.setQueryData(['accounts', undefined], [])
  client.setQueryData(['nw-history', 12], [])
  client.setQueryData(['exchange-rates'], { rates: {}, status: [] })
  const worth = renderHtml(NetWorthWidget, {}, { client })
  expect(worth).not.toContain('Link an account')
  expect(worth).toContain('href="/accounts"')

  const recent = readFileSync('components/dashboard/recent-transactions-widget.tsx', 'utf8')
  expect(RecentTransactionsWidget).toBeDefined()
  expect(recent).not.toContain('Link an account')
  expect(recent).toContain('Connect a bank or import a CSV')
})

test('copy for a user with no bank connection names the CSV import too', () => {
  const list = readFileSync('components/finance/transaction-list.tsx', 'utf8')
  expect(list).toContain('Connect a bank or import a CSV')
  expect(list).toContain('href="/settings/import"')
  const goal = readFileSync('components/goals/goal-form-modal.tsx', 'utf8')
  expect(goal).not.toContain('Connect one in Settings')
  expect(goal).toContain('href="/settings/accounts"')
  const reports = readFileSync('app/reports/page.tsx', 'utf8')
  expect(reports).not.toContain('Connect a bank to import transactions')
  expect(reports).toContain('href="/settings/import"')
})

test('Sync all accounts shows only with a bank connection', () => {
  const page = readFileSync('app/accounts/page.tsx', 'utf8')
  expect(page).toMatch(/hasBanks \? \(\s*<button[\s\S]*?aria-label="Sync all accounts"/)
})

test('the Business module is described before its example source is named', () => {
  const client = testClient()
  client.setQueryData(['profile'], {
    displayName: null,
    businessEnabled: false,
    timeZone: 'America/Toronto',
  })
  const gate = renderHtml(BusinessGate, {}, { client })
  expect(gate).toContain('business-bank snapshot')
  expect(gate.indexOf('Venn')).toBeGreaterThan(gate.indexOf('business-bank snapshot'))
  const settings = readFileSync('components/settings/profile-settings.tsx', 'utf8')
  expect(settings).not.toContain('from Venn snapshots')
  expect(settings).toContain('business-bank snapshot')
})

test('Reports follows this month until a month is picked', () => {
  const page = readFileSync('app/reports/page.tsx', 'utf8')
  expect(page).toContain('useState<string | null>(null)')
  expect(page).not.toContain('setMonth(currentMonth)')
})

test('a goal value defaults to today in the user’s time zone', () => {
  const action = readFileSync('actions/goals.ts', 'utf8')
  const modal = readFileSync('components/goals/goal-value-modal.tsx', 'utf8')
  for (const src of [action, modal]) {
    expect(src).not.toContain('new Date().toISOString().slice(0, 10)')
    expect(src).toContain('dayInZone(')
  }
  expect(action).toContain('readTimeZone(userId)')
  expect(modal).toContain('useTimeZone()')
})

test('the Review balances step names the currency of an account not in CAD', () => {
  const steps = readFileSync('components/review/review-steps.tsx', 'utf8')
  expect(steps).toContain('currencyOf.get(b.accountId)')
  expect(steps).toContain('currency !== BASE_CURRENCY')
})
