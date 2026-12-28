import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

// Each tab title is the page's plain name, under the `· Finance Hub` template.
const TITLES: Record<string, string> = {
  'app/accounts/layout.tsx': 'Accounts',
  'app/transactions/layout.tsx': 'Transactions',
  'app/reports/layout.tsx': 'Reports',
  'app/settings/rules/layout.tsx': 'Rules',
  'app/settings/accounts/layout.tsx': 'Accounts',
  'app/settings/import/layout.tsx': 'Import',
}

test('page titles are the plain page names', () => {
  for (const [file, title] of Object.entries(TITLES)) {
    expect(readFileSync(file, 'utf8'), file).toContain(`title: '${title}',`)
  }
  expect(readFileSync('app/layout.tsx', 'utf8')).toContain("template: '%s · Finance Hub'")
  // Settings repeats the template: a plain title there drops it for the pages below.
  expect(readFileSync('app/settings/layout.tsx', 'utf8')).toContain(
    "title: { default: 'Settings', template: '%s · Finance Hub' }"
  )
})
