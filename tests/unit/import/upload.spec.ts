import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import { detectUpload, dropKnownRows, toParsedSources } from '../../../lib/import/upload'
import { fingerprint, type ParsedSource } from '../../../lib/import/pipeline'
import { rowsToRecategorise, type PastRow } from '../../../lib/finance/apply-rule'
import type { MatchableRule } from '../../../lib/import/rules'

// Synthetic files only: made-up merchants, amounts and account numbers.
const d = (v: string) => new Prisma.Decimal(v)

const MONARCH =
  'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id\r\n' +
  '2025-02-03,Sample Cafe,Coffee,Test Card,SAMPLE CAFE,,-4.50,,,,,,false,id-1\r\n'
const CIBC_VISA =
  '"Date","Description","Debit","Credit",""\n"2025-02-03","SAMPLE SHOP","12.00","","4500********0000"\n'
const CIBC_CHEQUING = 'Date,Transaction,Debit,Credit\n2025-02-03,SAMPLE PAYROLL,,100.00\n'
const WS_CARD =
  'transaction_date,post_date,type,details,amount,currency\n2025-02-03,2025-02-04,Purchase,Sample Store,9.99,CAD\n'
const WS_STATEMENT =
  'date,transaction,description,amount,balance,currency\n2025-02-03,DEP,Sample deposit,50,50,CAD\n'

test('detects each known format from its header', () => {
  expect(detectUpload({ filename: 'm.csv', text: MONARCH }).source).toBe('monarch')
  expect(detectUpload({ filename: 'v.csv', text: CIBC_VISA }).source).toBe('cibc_visa')
  const chequing = detectUpload({ filename: 'c.csv', text: CIBC_CHEQUING })
  expect(chequing.source).toBe('cibc_chequing')
  expect(chequing.rows[0]!.sourceKey).toBe('cibc-chequing')
  const card = detectUpload({ filename: 'card.csv', text: WS_CARD })
  expect(card.source).toBe('wealthsimple_card')
  expect(card.rows[0]!.amount.equals(d('-9.99'))).toBe(true)
})

test('wealthsimple statements need their file name; investment accounts are context only', () => {
  const cash = detectUpload({
    filename: 'Sample-2025-02-01-monthly-statement-transactions-WK0TEST01CAD.csv',
    text: WS_STATEMENT,
  })
  expect(cash.source).toBe('wealthsimple')
  expect(cash.role).toBe('ledger')
  expect(cash.rows[0]!.sourceKey).toBe('WK0TEST01')
  const invest = detectUpload({
    filename: 'Sample-2025-02-01-monthly-statement-transactions-HQ0TEST01CAD.csv',
    text: WS_STATEMENT,
  })
  expect(invest.role).toBe('context')
  expect(() => detectUpload({ filename: 'statement.csv', text: WS_STATEMENT })).toThrow(
    /statement\.csv/
  )
})

test('an unknown header is rejected with the file name', () => {
  expect(() => detectUpload({ filename: 'other.csv', text: 'a,b,c\n1,2,3\n' })).toThrow(
    /other\.csv: not a known export format/
  )
})

test('files of one source become one parsed source', () => {
  const a = detectUpload({ filename: 'a.csv', text: CIBC_VISA })
  const b = detectUpload({ filename: 'b.csv', text: CIBC_VISA })
  const c = detectUpload({ filename: 'c.csv', text: CIBC_CHEQUING })
  const sources = toParsedSources([a, b, c])
  expect(sources).toHaveLength(2)
  expect(sources[0]).toMatchObject({ source: 'cibc_visa', filename: '2 files', role: 'ledger' })
  expect(sources[0]!.rows).toHaveLength(2)
})

test('known rows are dropped one for one; unmapped rows are kept', () => {
  const row = { date: '2025-02-03', amount: d('-12'), description: 'Sample shop' }
  const parsed: ParsedSource = {
    source: 'cibc_visa',
    filename: 'v.csv',
    role: 'ledger',
    rows: [
      { ...row, sourceKey: 'cibc-visa', originalDescription: 'x', pending: false },
      { ...row, sourceKey: 'cibc-visa', originalDescription: 'x', pending: false },
      { ...row, sourceKey: 'unknown', originalDescription: 'x', pending: false },
    ],
  }
  const known = new Map([[fingerprint(row, 'acc-1'), 1]])
  const accountFor = (_s: string, key: string) => (key === 'cibc-visa' ? 'acc-1' : undefined)
  const { sources, skipped } = dropKnownRows([parsed], accountFor, known)
  expect(skipped).toBe(1)
  expect(sources[0]!.rows.map((r) => r.sourceKey)).toEqual(['cibc-visa', 'unknown'])
})

test('applying a rule to past rows never overwrites a category the user chose', () => {
  const rule: MatchableRule = {
    pattern: 'sample cafe',
    field: 'MERCHANT',
    matchType: 'CONTAINS',
    amountOp: 'LT',
    amountValue: d('0'),
    accountId: null,
    categoryId: 'cat-coffee',
    priority: 0,
  }
  const base = {
    accountId: 'acc-1',
    amount: d('-4'),
    description: 'Sample Cafe #12',
    originalDescription: 'SAMPLE CAFE 12',
    categoryId: null,
    categorySource: null,
  }
  const rows: PastRow[] = [
    { ...base, id: 'match' },
    { ...base, id: 'user', categoryId: 'cat-other', categorySource: 'USER' },
    { ...base, id: 'already', categoryId: 'cat-coffee', categorySource: 'RULE' },
    { ...base, id: 'refund', amount: d('4') },
    { ...base, id: 'import', categoryId: 'cat-other', categorySource: 'IMPORT' },
    { ...base, id: 'other', description: 'Another shop' },
  ]
  expect(rowsToRecategorise(rule, rows)).toEqual(['match', 'import'])
})

test('detects Amex activity files and merges their shared edge rows', () => {
  const head = 'Date,Date Processed,Description,Amount'
  const a = detectUpload({
    filename: 'activity.csv',
    text: `${head}\n04 Dec 2099,04 Dec 2099,EDGE,5.00`,
  })
  const b = detectUpload({
    filename: 'activity (1).csv',
    text: `${head}\n04 Dec 2099,05 Dec 2099,EDGE,5.00\n06 Dec 2099,06 Dec 2099,NEXT,1.00`,
  })
  expect(a.source).toBe('amex')
  const [source] = toParsedSources([a, b])
  expect(source!.rows.map((r) => r.description)).toEqual(['EDGE', 'NEXT'])
})
