import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

// Hide balances is a per-device switch that masks net worth and account
// balances on screen. Every place a balance is drawn must go through
// PrivateBalance, or it leaks while the switch is on.

const read = (path: string) => readFileSync(path, 'utf8')

test('every screen that draws a balance masks it', () => {
  for (const file of [
    'components/dashboard/net-worth-widget.tsx',
    'components/finance/net-worth-tracker.tsx',
    'components/finance/net-worth-chart.tsx',
    'components/runway/personal-runway.tsx',
    'components/goals/goal-card.tsx',
    'components/dashboard/goals-widget.tsx',
    'components/budget/goal-progress-lines.tsx',
    'components/business/business-screen.tsx',
  ]) {
    expect(read(file), file).toContain('<PrivateBalance>')
  }
})

test('the eye button sits by the net worth figure on Accounts and the dashboard', () => {
  expect(read('components/finance/net-worth-tracker.tsx')).toContain('<HideBalancesButton')
  expect(read('components/dashboard/net-worth-widget.tsx')).toContain('<HideBalancesButton')
})

test('the choice stays on the device and the button says what it will do', () => {
  const hook = read('hooks/use-hide-balances.ts')
  expect(hook).toContain('localStorage')
  // No server round trip: hiding changes what is drawn, not what is saved.
  expect(hook).not.toContain('prisma')
  const ui = read('components/ui/private-balance.tsx')
  expect(ui).toContain("hidden ? 'Show balances' : 'Hide balances'")
  expect(ui).toContain('aria-pressed={hidden}')
  expect(ui).toContain('sr-only')
})

test('a goal hides its percentage, bar and pace with its balance', () => {
  // Beside a visible target, any of the three gives the balance away.
  expect(read('components/dashboard/goals-widget.tsx')).toContain('answerable && !hidden')
  expect(read('components/goals/goal-card.tsx')).toContain(
    "hideBalances && goal.kind !== 'REVENUE'"
  )
  expect(read('components/budget/goal-progress-lines.tsx')).toContain(
    'g.current !== null && !hidden'
  )
})
