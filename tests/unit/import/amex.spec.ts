import { test, expect } from '@playwright/test'
import { AMEX_KEY, mergeAmexFiles, parseAmex } from '../../../lib/import/parsers/amex'

// Made-up merchants and figures.
const HEAD = 'Date,Date Processed,Description,Amount'
const BOM = String.fromCharCode(0xfeff)

test('charges become money out, payments money in; dates to ISO', () => {
  const rows = parseAmex(
    [
      HEAD,
      '05 Dec 2099,06 Dec 2099,TEST SHOP          TORONTO,12.34',
      '02 Dec 2099,02 Dec 2099,PAYMENT RECEIVED - THANK YOU,-56.78',
      '1 Jan 2099,1 Jan 2099,"TEST, CAFE",0.00',
    ].join('\n')
  )
  expect(rows.map((r) => [r.date, r.amount.toFixed(2), r.description])).toEqual([
    ['2099-12-05', '-12.34', 'TEST SHOP TORONTO'],
    ['2099-12-02', '56.78', 'PAYMENT RECEIVED - THANK YOU'],
    ['2099-01-01', '0.00', 'TEST, CAFE'],
  ])
  expect(rows[0]!.sourceKey).toBe(AMEX_KEY)
  expect(rows[0]!.pending).toBe(false)
})

test('a BOM and a quoted thousands amount', () => {
  const rows = parseAmex(BOM + `${HEAD}\n10 Mar 2099,10 Mar 2099,TEST,"1,234.50"`)
  expect(rows[0]!.amount.toFixed(2)).toBe('-1234.50')
})

test('refuses an unknown header, a bad date or a bad amount', () => {
  expect(() => parseAmex('Date,Description,Amount\n')).toThrow(/header/)
  expect(() => parseAmex(`${HEAD}\n2099-03-10,x,TEST,1.00`)).toThrow(/bad date/)
  expect(() => parseAmex(`${HEAD}\n10 Mar 2099,x,TEST,abc`)).toThrow(/bad amount/)
})

test('merge: drops a row another file already had, keeps repeats inside one file', () => {
  const a = parseAmex(
    [HEAD, '04 Dec 2099,04 Dec 2099,EDGE SHOP,5.00', '01 Dec 2099,01 Dec 2099,BUS,2.50'].join('\n')
  )
  const b = parseAmex(
    [
      HEAD,
      '06 Dec 2099,06 Dec 2099,BUS,2.50',
      '06 Dec 2099,06 Dec 2099,BUS,2.50',
      '04 Dec 2099,05 Dec 2099,EDGE  SHOP,5.00', // same row, listed again at the period edge
      '04 Dec 2099,05 Dec 2099,OTHER SHOP,5.00', // same day and amount, different charge
    ].join('\n')
  )
  const { rows, dropped } = mergeAmexFiles([a, b])
  expect(dropped).toBe(1)
  expect(rows.map((r) => `${r.date} ${r.description} ${r.amount.toFixed(2)}`)).toEqual([
    '2099-12-01 BUS -2.50',
    '2099-12-04 EDGE SHOP -5.00',
    '2099-12-04 OTHER SHOP -5.00',
    '2099-12-06 BUS -2.50',
    '2099-12-06 BUS -2.50',
  ])
})

test('merge: a later file with more copies of a key keeps only the extra ones', () => {
  const one = parseAmex(`${HEAD}\n06 Dec 2099,06 Dec 2099,BUS,2.50`)
  const two = parseAmex(
    `${HEAD}\n06 Dec 2099,06 Dec 2099,BUS,2.50\n06 Dec 2099,06 Dec 2099,BUS,2.50`
  )
  const { rows, dropped } = mergeAmexFiles([one, two])
  expect(rows).toHaveLength(2)
  expect(dropped).toBe(1)
})
