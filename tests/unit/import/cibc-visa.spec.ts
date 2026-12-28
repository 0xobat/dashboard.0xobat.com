import { test, expect } from '@playwright/test'
import { parseCibcVisa } from '../../../lib/import/parsers/cibc-visa'
import type { ParsedRow } from '../../../lib/import/parsers/types'

const at = (rows: ParsedRow[], i: number): ParsedRow => {
  const row = rows[i]
  if (!row) throw new Error(`no row ${i}`)
  return row
}

// Synthetic rows written to the real header layouts. No real figures or merchants.
const VISA = [
  'Date,Description,Debit,Credit,',
  '2026-03-14,"SAMPLE CAFE TORONTO, ON",12.5,,1111********2222',
  '2026-03-12,PAYMENT THANK YOU/PAIEMEN T ME...,,300,1111********2222',
  '2026-03-10,SAMPLE   GROCER    LTD ,7.05,,3333********4444',
  '2026-03-09,"SAMPLE ""QUOTED"" SHOP",1,,1111********2222',
  '',
].join('\n')

test('debit is money out, credit is money in, keyed cibc-visa', () => {
  const rows = parseCibcVisa(VISA)
  expect(rows).toHaveLength(4)
  expect(rows.map((r) => r.sourceKey)).toEqual(Array(4).fill('cibc-visa'))
  expect(rows.map((r) => r.amount.toString())).toEqual(['-12.5', '300', '-7.05', '-1'])
  expect(rows.every((r) => r.pending === false)).toBe(true)
  expect(at(rows, 0).date).toBe('2026-03-14')
})

test('quoted commas stay in the description', () => {
  expect(at(parseCibcVisa(VISA), 0).description).toBe('SAMPLE CAFE TORONTO, ON')
})

test('whitespace is collapsed in description but kept in originalDescription', () => {
  const row = at(parseCibcVisa(VISA), 2)
  expect(row.description).toBe('SAMPLE GROCER LTD')
  expect(row.originalDescription).toBe('SAMPLE   GROCER    LTD ')
})

test('amounts carrying thousands separators parse exactly', () => {
  const csv =
    'Date,Description,Debit,Credit,\n2026-01-02,SAMPLE STORE,"1,234.56",,1111********2222\n'
  expect(at(parseCibcVisa(csv), 0).amount.toString()).toBe('-1234.56')
})

test('chequing CSV shares the parser under its own key', () => {
  const csv = [
    'Date,Transaction,Debit,Credit',
    '2026-02-01,Internet Banking E-TRANSFER 000000000000 Sample Person,,45.10',
    '2026-02-02,Branch Transaction SERVICE CHARGE ADD TXN$1.00;MONTHLY$2.00 RECORD-KEEPING N/A,3,',
  ].join('\r\n')
  const rows = parseCibcVisa(csv, 'cibc-chequing')
  expect(rows.map((r) => [r.sourceKey, r.amount.toString()])).toEqual([
    ['cibc-chequing', '45.1'],
    ['cibc-chequing', '-3'],
  ])
  expect(at(rows, 1).description).toContain('ADD TXN$1.00;MONTHLY$2.00')
})

test('a row with both or neither of Debit and Credit throws with its line', () => {
  expect(() => parseCibcVisa('Date,Description,Debit,Credit,\n2026-01-01,X,1,2,c\n')).toThrow(
    /line 2/
  )
  expect(() => parseCibcVisa('Date,Description,Debit,Credit,\n2026-01-01,X,,,c\n')).toThrow(
    /line 2/
  )
})

test('a bad amount, date or header throws', () => {
  expect(() => parseCibcVisa('Date,Description,Debit,Credit,\n2026-01-01,X,1.234,,c\n')).toThrow(
    /bad amount/
  )
  expect(() => parseCibcVisa('Date,Description,Debit,Credit,\n01/02/2026,X,1,,c\n')).toThrow(
    /bad date/
  )
  expect(() => parseCibcVisa('When,What,Out,In\n')).toThrow(/unexpected header/)
})

test('empty input yields no rows', () => {
  expect(parseCibcVisa('')).toEqual([])
  expect(parseCibcVisa('Date,Description,Debit,Credit,\n')).toEqual([])
})
