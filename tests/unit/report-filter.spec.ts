import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { countedInReports } from '../../lib/finance/queries'

test('countedInReports keeps live-sync rows and published batches only', () => {
  expect(countedInReports()).toEqual({
    OR: [{ importBatchId: null }, { importBatch: { status: 'PUBLISHED' } }],
  })
})

test('countedInReports returns a fresh object each call', () => {
  expect(countedInReports()).not.toBe(countedInReports())
})

test('ledgerRows (runway and savings rate) applies the report filter', () => {
  const src = readFileSync('lib/finance/queries.ts', 'utf8')
  const body = src.match(/async function ledgerRows\([\s\S]*?\n}\n/)?.[0]
  expect(body).toBeTruthy()
  expect(body).toMatch(/where:\s*\{[^}]*\.\.\.countedInReports\(\)/)
})

test('every screen and report transaction query applies the report filter', () => {
  const src = readFileSync('lib/finance/queries.ts', 'utf8')
  for (const fn of [
    'transactionWhere',
    'getSpendingByCategory',
    'ledgerRows',
    'countUncategorizedTransactions',
  ]) {
    const body = src.match(new RegExp(`function ${fn}\\([\\s\\S]*?\\n}\\n`))?.[0]
    expect(body, fn).toContain('...countedInReports()')
  }
  expect(readFileSync('lib/finance/cashflow-report.ts', 'utf8')).toContain('...countedInReports()')
})
