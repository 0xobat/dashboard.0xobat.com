import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

test('autonomous sync has no insights dependency', () => {
  const src = readFileSync('lib/plaid/sync-all.ts', 'utf8')
  expect(src).not.toMatch(/insight/i)
})
