import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import { applyUntil, capCutovers, lastFullMonth, parseUntil } from '../../../lib/import/until'
import type { ExportFolder } from '../../../lib/import/sources'
import type { ParsedRow } from '../../../lib/import/parsers/types'

// Made-up dates and amounts.
const row = (sourceKey: string, date: string): ParsedRow => ({
  sourceKey,
  date,
  amount: new Prisma.Decimal('-1.00'),
  description: 'sample',
  originalDescription: 'sample',
  pending: false,
})

const folder = (): ExportFolder => ({
  sources: [
    {
      source: 'cibc_visa',
      filename: 'visa.csv',
      rows: [row('V', '2099-10-30'), row('V', '2099-11-02')],
    },
    {
      source: 'cibc_chequing',
      filename: 'chq.csv',
      rows: [row('C', '2099-10-31'), row('C', '2099-11-01')],
    },
    { source: 'monarch', filename: 'm.csv', rows: [row('M', '2099-11-05')] },
  ],
  keys: [],
  wealthsimpleFiles: [
    {
      filename: 'oct',
      accountNumber: 'W1',
      displayName: 'W',
      month: '2099-10',
      rows: [row('W1', '2099-10-15')],
    },
    {
      filename: 'nov',
      accountNumber: 'W1',
      displayName: 'W',
      month: '2099-11',
      rows: [row('W1', '2099-11-03')],
    },
  ],
  cibcChequingCsv: [row('C', '2099-10-31'), row('C', '2099-11-01')],
  cibcStatements: [],
  wealthsimplePdfs: [],
  amexOverlapDropped: 0,
  amexPeriods: [{ filename: 'a', rows: [row('A', '2099-10-31'), row('A', '2099-11-01')] }],
  monarchRows: [row('M', '2099-10-01'), row('M', '2099-11-05')],
})

test('until: rows after the date are dropped from every row source; the day itself stays', () => {
  const cut = applyUntil(folder(), '2099-10-31')
  expect(cut.sources.map((s) => s.rows.map((r) => r.date))).toEqual([
    ['2099-10-30'],
    ['2099-10-31'],
    [],
  ])
  expect(cut.monarchRows.map((r) => r.date)).toEqual(['2099-10-01'])
  expect(cut.amexPeriods[0]!.rows.map((r) => r.date)).toEqual(['2099-10-31'])
  // A statement month after the date goes entirely.
  expect(cut.wealthsimpleFiles.map((f) => f.month)).toEqual(['2099-10'])
})

test('until: the files used for reconciliation are left whole', () => {
  const cut = applyUntil(folder(), '2099-10-31')
  expect(cut.cibcChequingCsv).toHaveLength(2)
})

test('until: a mid-month date keeps that month’s statement, cut at the date', () => {
  const cut = applyUntil(folder(), '2099-11-02')
  expect(cut.wealthsimpleFiles.map((f) => [f.month, f.rows.length])).toEqual([
    ['2099-10', 1],
    ['2099-11', 0],
  ])
  expect(cut.sources[0]!.rows.map((r) => r.date)).toEqual(['2099-10-30', '2099-11-02'])
})

test('no until: the folder is unchanged', () => {
  const f = folder()
  expect(applyUntil(f, undefined)).toBe(f)
})

test('cutovers are capped at until; earlier ones keep their date', () => {
  const capped = capCutovers(
    new Map([
      ['card', '2099-11-17'],
      ['cash', '2099-10-31'],
      ['old', '2099-06-30'],
    ]),
    '2099-10-31'
  )
  expect([...capped]).toEqual([
    ['card', '2099-10-31'],
    ['cash', '2099-10-31'],
    ['old', '2099-06-30'],
  ])
  expect([...capCutovers(new Map([['card', '2099-11-17']]), undefined)]).toEqual([
    ['card', '2099-11-17'],
  ])
})

test('parseUntil accepts real dates only', () => {
  expect(parseUntil(undefined)).toBeUndefined()
  expect(parseUntil('2099-10-31')).toBe('2099-10-31')
  expect(() => parseUntil('2099-10-32')).toThrow()
  expect(() => parseUntil('2099-02-30')).toThrow()
  expect(() => parseUntil('31/10/2099')).toThrow()
})

test('last full month: a month-end date counts its own month', () => {
  expect(lastFullMonth('2099-10-31')).toBe('2099-10')
  expect(lastFullMonth('2099-11-17')).toBe('2099-10')
  expect(lastFullMonth('2100-01-05')).toBe('2099-12')
  expect(lastFullMonth('2099-02-28')).toBe('2099-02')
})
