import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { LEDGER_KEYS } from '../../hooks/report-queries'
import { PLAID_CONNECT_QUERY_KEYS } from '../../lib/plaid/connect-queries'

test('a new connection refreshes accounts, connections, transactions and balance history', () => {
  const roots = PLAID_CONNECT_QUERY_KEYS.map((k) => k[0])
  for (const key of ['accounts', 'plaid-items', 'transactions', 'nw-history', 'personal-runway']) {
    expect(roots).toContain(key)
  }
})

test('every connect button passes a refresh callback', () => {
  // PlaidLinkButton refreshes nothing itself, so a use without onSuccess
  // leaves its page showing what it had before the bank connected.
  const files = [
    'components/finance/net-worth-tracker.tsx',
    'components/settings/plaid-settings.tsx',
    'app/reports/page.tsx',
  ]
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    const buttons = src.match(/<PlaidLinkButton\b[^>]*>/g) ?? []
    expect(buttons.length, file).toBeGreaterThan(0)
    for (const b of buttons) expect(b, file).toMatch(/onSuccess=/)
  }
})

test('a sync and a reconnect both refresh the account rows that show balances', () => {
  const src = readFileSync('hooks/use-plaid.ts', 'utf8')
  // The shared list; its keys are pinned in report-queries.spec.ts.
  expect(LEDGER_KEYS).toContain('accounts')
  for (const hook of ['useSyncBanks', 'useReauthorizePlaidItem']) {
    const from = src.slice(src.indexOf(`export function ${hook}`))
    expect(from.slice(0, from.indexOf('\nexport function')), hook).toContain('invalidateLedger(')
  }
  expect(src).not.toContain("'nw-accounts'")
})
