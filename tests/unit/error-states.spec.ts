import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import ReportsPage from '../../app/reports/page'
import RecurringPage from '../../app/recurring/page'
import GoalsPage from '../../app/goals/page'
import { BudgetScreen } from '../../components/budget/budget-screen'
import { BusinessScreen } from '../../components/business/business-screen'
import { BudgetWidget } from '../../components/dashboard/budget-widget'
import { BusinessWidget } from '../../components/dashboard/business-widget'
import { GoalsWidget } from '../../components/dashboard/goals-widget'
import { NetWorthWidget } from '../../components/dashboard/net-worth-widget'
import { RecentTransactionsWidget } from '../../components/dashboard/recent-transactions-widget'
import { RecurringWidget } from '../../components/dashboard/recurring-widget'
import { RunwayWidget } from '../../components/dashboard/runway-widget'
import { SavingWidget } from '../../components/dashboard/saving-widget'
import { SpendingWidget } from '../../components/dashboard/spending-widget'
import { WeeklyAllowanceWidget } from '../../components/dashboard/weekly-allowance-widget'
import { NetWorthTracker } from '../../components/finance/net-worth-tracker'
import { TransactionList } from '../../components/finance/transaction-list'
import { SuggestionsSection } from '../../components/recurring/suggestions-section'
import { SavingSection } from '../../components/reports/saving-section'
import { ReviewMonthList } from '../../components/review/review-month-list'
import { ReviewWalkthrough } from '../../components/review/review-walkthrough'
import { BusinessRunway } from '../../components/runway/business-runway'
import { PersonalRunway } from '../../components/runway/personal-runway'
import { PlaidSettings } from '../../components/settings/plaid-settings'
import { errorText } from '../../lib/error-text'
import { isReviewableMonth } from '../../lib/finance/month-close-view'
import { loadFailed } from '../../lib/query-state'
import { failQuery, renderFailed, renderHtml, renderOffline, testClient } from './helpers/render'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Screen = [
  name: string,
  component: (props: any) => React.ReactNode,
  props: object,
  /** What the screen says when there really is nothing. */
  empty: string,
]

const SCREENS: Screen[] = [
  ['spending card', SpendingWidget, { month: '2026-12' }, '$0'],
  ['weekly card', WeeklyAllowanceWidget, {}, 'Set a flexible budget'],
  ['budget card', BudgetWidget, { month: '2026-12' }, 'No budget for this month'],
  ['business card', BusinessWidget, {}, 'No business snapshot yet'],
  ['goals card', GoalsWidget, {}, 'goals yet'],
  ['net worth card', NetWorthWidget, {}, 'No balances recorded'],
  ['recent transactions card', RecentTransactionsWidget, {}, 'No transactions yet'],
  ['recurring card', RecurringWidget, { month: '2026-12' }, 'No recurring bills'],
  ['runway card', RunwayWidget, {}, 'Not set'],
  ['saving card', SavingWidget, {}, 'No savings accounts'],
  ['bank connections', PlaidSettings, {}, 'No banks connected'],
  ['transactions', TransactionList, {}, 'No transactions'],
  ['accounts', NetWorthTracker, {}, 'No accounts yet'],
  ['budget page', BudgetScreen, {}, 'No budget'],
  ['business page', BusinessScreen, {}, 'No business snapshot'],
  ['personal runway', PersonalRunway, {}, 'No runway'],
  ['business runway', BusinessRunway, {}, 'No business snapshot'],
  ['recurring suggestions', SuggestionsSection, {}, 'No suggestions'],
  ['recurring page', RecurringPage, {}, 'No recurring'],
  ['goals page', GoalsPage, {}, 'No goals yet'],
  ['saving report', SavingSection, {}, 'No savings'],
  ['review list', ReviewMonthList, {}, 'No months to review'],
  ['review', ReviewWalkthrough, { month: '2025-02' }, 'be reviewed'],
]

for (const [name, component, props, empty] of SCREENS) {
  test(`${name}: a failed load says so and offers a retry`, async () => {
    const html = await renderFailed(component, props)
    expect(html).not.toContain(empty)
    expect(html).toMatch(/could not/i)
    expect(html).toContain('Try again</button>')
  })

  test(`${name}: opened offline, it does not read as empty`, () => {
    const html = renderOffline(component, props)
    expect(html).not.toContain(empty)
    expect(html).toContain('Try again</button>')
  })
}

const summary = (spent: number) => ({
  income: 0,
  fixed: 0,
  personal: -spent,
  uncategorisedOut: 0,
  setAside: 0,
})

test('the Spending card does not compare with a month that failed to load', async () => {
  const client = testClient()
  await failQuery(client, ['cashflow-summary', '2026-12'])
  client.setQueryData(['cashflow-summary', '2026-11'], summary(900))
  const html = renderHtml(SpendingWidget, { month: '2026-12' }, { client })
  expect(html).not.toContain('$0')
  expect(html).not.toContain('less than all of')
  expect(html).toContain('Try again</button>')
})

test('one side of the runway card failing leaves the other side readable', async () => {
  const client = testClient()
  client.setQueryData(['business'], { snapshot: null, figures: null })
  const html = await renderFailed(RunwayWidget, {}, client)
  expect(html.match(/Could not load/g)).toHaveLength(1)
})

test('Reports shows no totals when its month did not load', async () => {
  // Reports waits for hydration before it draws figures, so read the source.
  const page = readFileSync('app/reports/page.tsx', 'utf8')
  expect(page).toContain('const monthFailed = loadFailed(m5, breakdownQuery)')
  expect(page).toMatch(/\{monthFailed \? \([\s\S]*?<LoadError/)
  const html = await renderFailed(ReportsPage, {})
  expect(html).not.toContain('$0')
  expect(html).not.toContain('Connect a bank')
})

test('a refresh that fails keeps the figures already on screen', () => {
  expect(loadFailed({ data: [1], isError: true, fetchStatus: 'idle' })).toBe(false)
  expect(loadFailed({ data: undefined, isError: true, fetchStatus: 'idle' })).toBe(true)
  expect(loadFailed({ data: undefined, isError: false, fetchStatus: 'paused' })).toBe(true)
  expect(loadFailed({ data: undefined, isError: false, fetchStatus: 'fetching' })).toBe(false)
})

test('only a month outside the review range is called not reviewable', () => {
  expect(isReviewableMonth('2025-01', '2026-12')).toBe(true)
  expect(isReviewableMonth('2026-11', '2026-12')).toBe(true)
  expect(isReviewableMonth('2026-12', '2026-12')).toBe(false)
  expect(isReviewableMonth('2024-12', '2026-12')).toBe(false)
  expect(isReviewableMonth('2026-13', '2027-12')).toBe(false)
  expect(isReviewableMonth('nonsense', '2026-12')).toBe(false)
  // A month that can never be reviewed keeps its own message, with no retry.
  const html = renderOffline(ReviewWalkthrough, { month: '2024-12' })
  expect(html).not.toContain('Try again')
})

test('a failed save shows the reason only when it is meant for people', () => {
  expect(errorText(new Error('Name is required'), 'Could not save')).toBe('Name is required')
  const masked = Object.assign(new Error('An error occurred in the Server Components render.'), {
    digest: '123',
  })
  expect(errorText(masked, 'Could not save')).toBe('Could not save')
  expect(errorText(new TypeError('Failed to fetch'), 'Could not save')).toBe('Could not save')
  expect(errorText('nope', 'Could not save')).toBe('Could not save')
})

test('settings pages keep a load failure apart from an empty list', () => {
  for (const page of ['accounts', 'categories', 'rules', 'import']) {
    const src = readFileSync(`app/settings/${page}/page.tsx`, 'utf8')
    expect(src, page).toContain('setLoadError(true)')
    expect(src, page).toMatch(/\) : loadError \? \([\s\S]*?<LoadError[\s\S]*?\.length === 0 \?/)
  }
})

test('every failed settings write is shown, not only logged', () => {
  for (const page of ['accounts', 'categories', 'rules', 'import']) {
    const src = readFileSync(`app/settings/${page}/page.tsx`, 'utf8')
    for (const [, body] of src.matchAll(/catch \(err\) \{([\s\S]*?)\n {4}\}/g)) {
      expect(body, page).toMatch(/toast\.error|set\w*(Error|Result)\(/)
    }
  }
})

test('deleting a rule asks first', () => {
  const src = readFileSync('app/settings/rules/page.tsx', 'utf8')
  expect(src).toContain('onClick={() => setDeleting(rule)}')
  expect(src).toContain('title="Delete this rule?"')
  expect(src).not.toContain('handleDelete(rule)')
})

test('there is an error page for a crash in a page and in the layout', () => {
  expect(readFileSync('app/error.tsx', 'utf8')).toContain('unstable_retry')
  expect(readFileSync('app/global-error.tsx', 'utf8')).toMatch(/<html[\s\S]*<body/)
})
