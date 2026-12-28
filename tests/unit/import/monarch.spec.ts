import { test, expect } from '@playwright/test'
import { normaliseName, parseMonarch } from '../../../lib/import/parsers/monarch'

const HEADER =
  'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id'

const csv = (...rows: string[]) => [HEADER, ...rows].join('\r\n') + '\r\n'

function at<T>(rows: T[], index: number): T {
  const row = rows[index]
  if (row === undefined) throw new Error(`no row ${index}`)
  return row
}

const one = (text: string) => at(parseMonarch(text), 0)

test('parses a signed row with CRLF line endings', () => {
  const rows = parseMonarch(
    csv(
      '2026-03-04,Corner Cafe,Coffee Shops,Test Card  (00000),CORNER CAFE #12 TOWN,,-4.50,,Shared,Reviewed,2026-03-05T10:00:00Z,,false,100000000000000001'
    )
  )
  expect(rows).toHaveLength(1)
  const row = at(rows, 0)
  expect(row.sourceKey).toBe('test card 00000')
  expect(row.date).toBe('2026-03-04')
  expect(row.amount.toFixed(2)).toBe('-4.50')
  expect(row.description).toBe('Corner Cafe')
  expect(row.originalDescription).toBe('CORNER CAFE #12 TOWN')
  expect(row.pending).toBe(false)
  expect(row.externalId).toBe('100000000000000001')
  expect(row.categoryName).toBe('Coffee Shops')
  expect(row.hidden).toBeUndefined()
})

test('money in stays positive and pending is read', () => {
  const row = one(
    csv(
      '2026-03-06,Payment Thank You,Credit Card Payment,Test Card  (00000),PAYMENT RECEIVED,,120.00,,Shared,,,,true,100000000000000002'
    )
  )
  expect(row.amount.toFixed(2)).toBe('120.00')
  expect(row.amount.isPositive()).toBe(true)
  expect(row.pending).toBe(true)
})

test('amounts stay exact decimals', () => {
  const rows = parseMonarch(
    csv(
      '2026-03-01,A,Misc,Acct,A,,0.10,,Shared,,,,false,1',
      '2026-03-01,B,Misc,Acct,B,,0.20,,Shared,,,,false,2'
    )
  )
  const a = at(rows, 0)
  const b = at(rows, 1)
  expect(a.amount.plus(b.amount).toString()).toBe('0.3')
})

test('stray whitespace and emoji in account and category names', () => {
  const rows = parseMonarch(
    csv(
      '2026-02-01,Shop,"Food, Drinks  & Snacks ",Chequing ,SHOP,,-10.00,,Shared,,,,false,11',
      '2026-02-02,Shop,Home,🏠  Home,SHOP,,-1.00,,Shared,,,,false,12',
      '2026-02-03,Shop,Books,Reserve  🧰,SHOP,,-2.00,,Shared,,,,false,13',
      '2026-02-04,Shop,Misc,🚲 Bike,SHOP,,-3.00,,Shared,,,,false,14'
    )
  )
  expect(rows.map((r) => r.sourceKey)).toEqual(['chequing', 'home', 'reserve', 'bike'])
  const category = at(rows, 0).categoryName ?? ''
  expect(category).toBe('Food, Drinks & Snacks')
  expect(normaliseName(category)).toBe('food drinks snacks')
})

test('two accounts differing only by spacing share a key', () => {
  expect(normaliseName('🏠  Home')).toBe(normaliseName('🏠 Home'))
})

test('normaliseName folds case, punctuation and apostrophes', () => {
  expect(normaliseName('Food, Drinks  & Snacks ')).toBe('food drinks snacks')
  expect(normaliseName("  Someone's  FUND (…AbCd) ")).toBe('someones fund abcd')
})

test('quoted fields with commas and quotes survive', () => {
  const row = one(
    csv('2026-01-10,"Shop, Inc","Misc",Acct,"SHOP ""ONLINE"", INC",,-9.99,,Shared,,,,false,21')
  )
  expect(row.description).toBe('Shop, Inc')
  expect(row.originalDescription).toBe('SHOP "ONLINE", INC')
})

test('a BOM and LF-only line endings parse the same', () => {
  const text = '﻿' + [HEADER, '2026-01-01,X,Misc,Acct,X,,-1.00,,Shared,,,,false,31'].join('\n')
  const rows = parseMonarch(text)
  expect(rows).toHaveLength(1)
  expect(at(rows, 0).sourceKey).toBe('acct')
})

test('header only yields no rows', () => {
  expect(parseMonarch(HEADER + '\r\n')).toEqual([])
  expect(parseMonarch('')).toEqual([])
})

test('a missing column throws', () => {
  expect(() => parseMonarch('Date,Merchant,Amount\r\n2026-01-01,X,-1.00\r\n')).toThrow(
    /missing column/
  )
})

test('a malformed amount throws with the line', () => {
  expect(() =>
    parseMonarch(
      csv(
        '2026-01-01,X,Misc,Acct,X,,-1.00,,Shared,,,,false,41',
        '2026-01-02,Y,Misc,Acct,Y,,$5,,Shared,,,,false,42'
      )
    )
  ).toThrow(/line 3: bad amount/)
})

test('a malformed date throws', () => {
  expect(() => parseMonarch(csv('03/04/2026,X,Misc,Acct,X,,-1.00,,Shared,,,,false,51'))).toThrow(
    /bad date/
  )
})

test('falls back between merchant and original statement when one is blank', () => {
  const row = one(csv('2026-01-01,,Misc,Acct,RAW TEXT,,-1.00,,Shared,,,,false,'))
  expect(row.description).toBe('RAW TEXT')
  expect(row.originalDescription).toBe('RAW TEXT')
  expect(row.externalId).toBeUndefined()
})
