import { test, expect } from '@playwright/test'
import {
  parseWealthsimpleCard,
  parseWealthsimpleFilename,
  parseWealthsimpleStatement,
  wealthsimpleStatementCloses,
} from '../../../lib/import/parsers/wealthsimple'

// Synthetic data only, written to the real header layouts.
const STATEMENT = [
  '"date","transaction","description","amount","balance","currency"',
  '"2025-03-02","E_TRFIN","Interac e-Transfer® Received","250.5","1250.5","CAD"',
  '"2025-03-04","SPEND","Card purchase, Example Store ∙∙∙∙0000","-12.25","1238.25","CAD"',
  '"2025-03-10","LOAN","Securities lending","0","1238.25","XYZ"',
  '"2025-03-31","INT","Interest earned","1.75","1240","CAD"',
  '',
].join('\n')

const CARD = [
  '"transaction_date","post_date","type","details","amount","currency"',
  '"2026-06-20","2026-06-22","Purchase","EXAMPLE SHOP","42.1","CAD"',
  '"2026-06-25","2026-06-25","Payment","From chequing account","-100","CAD"',
  '',
].join('\r\n')

test('the account number in the file name is the key, even with emoji and double spaces', () => {
  const name = '🏠  Home-2025-03-01-monthly-statement-transactions-WK00TEST1CAD.csv'
  expect(parseWealthsimpleFilename(`/some/dir/${name}`)).toEqual({
    displayName: '🏠  Home',
    month: '2025-03',
    accountNumber: 'WK00TEST1',
  })
  const other = '🏠 Home-2025-03-01-monthly-statement-transactions-WZ00TEST2CAD.csv'
  expect(parseWealthsimpleFilename(other).accountNumber).toBe('WZ00TEST2')
})

test('a file name that is not a statement is rejected', () => {
  expect(() => parseWealthsimpleStatement(STATEMENT, 'export.csv')).toThrow(/file name/)
})

test('statement rows keep sign, running balance and skip non-CAD rows', () => {
  const rows = parseWealthsimpleStatement(
    STATEMENT,
    '🎯  Goal-2025-03-01-monthly-statement-transactions-WK00TEST3CAD.csv'
  )
  expect(rows).toHaveLength(3)
  expect(rows.every((r) => r.sourceKey === 'WK00TEST3' && !r.pending)).toBe(true)
  expect(rows.map((r) => r.date)).toEqual(['2025-03-02', '2025-03-04', '2025-03-31'])
  expect(rows.map((r) => r.amount.toFixed(2))).toEqual(['250.50', '-12.25', '1.75'])
  expect(rows.map((r) => r.runningBalance?.toFixed(2))).toEqual(['1250.50', '1238.25', '1240.00'])
  expect(rows[1]?.description).toBe('Card purchase, Example Store ∙∙∙∙0000')
  expect(rows[1]?.originalDescription).toBe('SPEND: Card purchase, Example Store ∙∙∙∙0000')
})

test('a statement closes from its first and last balance even when rows are out of order', () => {
  // Posted order: +20, -50, -0.1, +5 from an opening of 1000. The file swaps the middle two.
  const csv = [
    '"date","transaction","description","amount","balance","currency"',
    '"2025-04-01","TRFIN","Transfer in","20","1020","CAD"',
    '"2025-04-03","FEE","Fee","-0.1","969.9","CAD"',
    '"2025-04-03","TRFOUT","Transfer out","-50","970","CAD"',
    '"2025-04-05","INT","Interest earned","5","974.9","CAD"',
  ].join('\n')
  const rows = parseWealthsimpleStatement(
    csv,
    'Chequing-2025-04-01-monthly-statement-transactions-WK00TEST4CAD.csv'
  )
  expect(wealthsimpleStatementCloses(rows)).toBe(true)
  const broken = rows.map((r, i) =>
    i === rows.length - 1 && r.runningBalance
      ? { ...r, runningBalance: r.runningBalance.plus(1) }
      : r
  )
  expect(wealthsimpleStatementCloses(broken)).toBe(false)
})

test('an unexpected statement header throws', () => {
  expect(() =>
    parseWealthsimpleStatement(
      '"date","amount"\n"2025-01-01","1"\n',
      'Chequing-2025-01-01-monthly-statement-transactions-WK00TEST5CAD.csv'
    )
  ).toThrow(/header/)
})

test('a bad amount throws with the line', () => {
  const csv = [
    '"date","transaction","description","amount","balance","currency"',
    '"2025-01-02","INT","Interest earned","1,000.00","5","CAD"',
  ].join('\n')
  expect(() =>
    parseWealthsimpleStatement(
      csv,
      'Chequing-2025-01-01-monthly-statement-transactions-WK00TEST6CAD.csv'
    )
  ).toThrow(/line 2/)
})

test('card amounts are negated: purchases out, payments in', () => {
  const rows = parseWealthsimpleCard(CARD)
  expect(rows).toHaveLength(2)
  expect(rows.every((r) => r.sourceKey === 'ws-card' && r.runningBalance === undefined)).toBe(true)
  expect(rows.map((r) => r.date)).toEqual(['2026-06-20', '2026-06-25'])
  expect(rows.map((r) => r.postedDate)).toEqual(['2026-06-22', '2026-06-25'])
  expect(rows.map((r) => r.amount.toFixed(2))).toEqual(['-42.10', '100.00'])
  expect(rows[0]?.description).toBe('EXAMPLE SHOP')
  expect(rows[1]?.originalDescription).toBe('Payment: From chequing account')
})

test('a bill payment listed twice (with and without payee) is counted once and the balance chains', () => {
  const csv = [
    '"date","transaction","description","amount","balance","currency"',
    '"2026-01-10","E_TRFIN","Interac e-Transfer® Received","500.0","600.0","CAD"',
    '"2026-01-12","OBP_OUT","Online bill payment (executed at 2026-01-12)","-40.0","520.0","CAD"',
    '"2026-01-12","OBP_OUT","Online bill payment for SAMPLE CARD, account ∙∙∙∙0000 (executed at 2026-01-12)","-40.0","520.0","CAD"',
    '"2026-01-20","SPEND","Sample Shop","-20.0","500.0","CAD"',
  ].join('\n')
  const rows = parseWealthsimpleStatement(
    csv,
    'Chequing-2026-01-01-monthly-statement-transactions-AB1234567CAD.csv'
  )
  expect(rows).toHaveLength(3)
  expect(rows.map((r) => r.description)).not.toContain(
    'Online bill payment (executed at 2026-01-12)'
  )
  expect(rows[rows.length - 1]?.runningBalance?.toString()).toBe('540')
})

test('two genuine identical named bill payments are both kept', () => {
  const csv = [
    '"date","transaction","description","amount","balance","currency"',
    '"2026-01-12","OBP_OUT","Online bill payment for SAMPLE CARD, account ∙∙∙∙0000 (executed at 2026-01-12)","-40.0","60.0","CAD"',
    '"2026-01-12","OBP_OUT","Online bill payment for SAMPLE CARD, account ∙∙∙∙0000 (executed at 2026-01-12)","-40.0","20.0","CAD"',
  ].join('\n')
  const rows = parseWealthsimpleStatement(
    csv,
    'Chequing-2026-01-01-monthly-statement-transactions-AB1234567CAD.csv'
  )
  expect(rows).toHaveLength(2)
})
