import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import { genericColumns, numericDateOrder, parseGeneric } from '../../../lib/import/parsers/generic'
import { detectUpload } from '../../../lib/import/upload'
import { parseAccountAliasInput, setAccountAlias } from '../../../lib/import/alias'
import { fakeTables, type Row } from '../helpers/fake-tables'

// Synthetic files only: made-up merchants, amounts and file names.
const d = (v: string) => new Prisma.Decimal(v)
const amounts = (rows: { amount: Prisma.Decimal }[]) => rows.map((r) => r.amount.toFixed(2))
const dates = (rows: { date: string }[]) => rows.map((r) => r.date)
const file = (dateCells: string[]) =>
  'Date,Description,Amount\n' + dateCells.map((c) => `${c},Sample row,-1.00\n`).join('')

test('one amount column: negative is money out, positive is money in', () => {
  const rows = parseGeneric(
    '\uFEFFPosted Date,Payee,AMOUNT,Balance\r\n' +
      '2026-01-05,Sample Cafe,-4.50,95.50\r\n' +
      '2026-01-06,Sample Payroll,"$1,200.00",1295.50\r\n' +
      '2026-01-07,Sample Refund,+ 3.25,1298.75\r\n',
    'Sample Savings (2026).csv'
  )
  expect(amounts(rows)).toEqual(['-4.50', '1200.00', '3.25'])
  expect(dates(rows)).toEqual(['2026-01-05', '2026-01-06', '2026-01-07'])
  expect(rows[0]).toMatchObject({
    sourceKey: 'sample savings 2026',
    description: 'Sample Cafe',
    originalDescription: 'Sample Cafe',
    pending: false,
  })
})

test('debit and credit columns, found by name anywhere in the header', () => {
  const rows = parseGeneric(
    'Balance,Deposits,Withdrawals,Memo,Transaction Date\n' +
      '90.00,,10.00,Sample Shop,2026-02-01\n' +
      '140.00,50.00,,Sample Deposit,2026-02-02\n' +
      '135.00,0.00,5.00,Sample Fee,2026-02-03\n',
    'everyday.csv'
  )
  expect(amounts(rows)).toEqual(['-10.00', '50.00', '-5.00'])
  expect(rows[0]!.description).toBe('Sample Shop')
  expect(rows[0]!.date).toBe('2026-02-01')
  expect(rows[0]!.sourceKey).toBe('everyday')

  const named = parseGeneric('date,name,debit,credit\n2026-02-01,Sample,2.00,\n', 'a.csv')
  expect(named[0]!.amount.equals(d('-2'))).toBe(true)
})

test('quoted fields keep their commas and quotes', () => {
  const rows = parseGeneric(
    'Date,Description,Amount\n' +
      '2026-03-01,"Sample Shop, Unit 4",-12.00\n' +
      '2026-03-02,"Sample ""Deli""   Bar","(1,234.56)"\n',
    'q.csv'
  )
  expect(rows[0]!.description).toBe('Sample Shop, Unit 4')
  expect(rows[1]!.description).toBe('Sample "Deli" Bar')
  expect(rows[1]!.originalDescription).toBe('Sample "Deli"   Bar')
  expect(amounts(rows)).toEqual(['-12.00', '-1234.56'])
})

test('reads year-first, month-name and numeric dates', () => {
  expect(
    dates(
      parseGeneric(
        'Date,Description,Amount\n' +
          '2026-01-05,A,-1\n' +
          '2026/1/6,B,-1\n' +
          '"Jan 7, 2026",C,-1\n' +
          'January 8 2026,D,-1\n' +
          '9 Jan 2026,E,-1\n' +
          '10-Sept-2026,F,-1\n' +
          '25/12/2026,G,-1\n',
        'd.csv'
      )
    )
  ).toEqual([
    '2026-01-05',
    '2026-01-06',
    '2026-01-07',
    '2026-01-08',
    '2026-01-09',
    '2026-09-10',
    '2026-12-25',
  ])
})

test('numeric dates are day-first or month-first by what the whole file shows', () => {
  expect(numericDateOrder(['03/04/2026', '25/04/2026'])).toBe('day-first')
  expect(numericDateOrder(['03/04/2026', '04/25/2026'])).toBe('month-first')
  expect(numericDateOrder(['03/04/2026', '2026-04-25'])).toBeNull()

  // The last row settles the first one.
  expect(dates(parseGeneric(file(['03/04/2026', '25/04/2026']), 'x.csv'))).toEqual([
    '2026-04-03',
    '2026-04-25',
  ])
  expect(dates(parseGeneric(file(['03/04/2026', '04-25-2026']), 'x.csv'))).toEqual([
    '2026-03-04',
    '2026-04-25',
  ])
  // The same number twice reads the same either way.
  expect(dates(parseGeneric(file(['05/05/2026']), 'x.csv'))).toEqual(['2026-05-05'])
})

test('a numeric date the file cannot settle is refused, not guessed', () => {
  expect(() => parseGeneric(file(['03/04/2026', '05/06/2026']), 'x.csv')).toThrow(
    /line 2: cannot tell whether "03\/04\/2026" is day first or month first.*YYYY-MM-DD/
  )
  expect(() => parseGeneric(file(['25/04/2026', '04/25/2026']), 'x.csv')).toThrow(
    /mix day-first and month-first/
  )
})

test('dates that do not exist are refused', () => {
  for (const bad of ['2026-02-30', '31/04/2026', 'Feb 30 2026', 'Foo 3 2026', '3/4/26', '']) {
    expect(() => parseGeneric(file([bad, '25/12/2026']), 'x.csv'), bad).toThrow(/line 2: bad date/)
  }
})

test('parentheses make an amount negative; bad and missing amounts name the line', () => {
  const rows = parseGeneric(
    'Date,Details,Amount\n2026-01-05,A,(12.34)\n2026-01-06,B,($5)\n2026-01-07,C,\u221210.00\n',
    'p.csv'
  )
  expect(amounts(rows)).toEqual(['-12.34', '-5.00', '-10.00'])

  expect(() =>
    parseGeneric('Date,Details,Amount\n2026-01-05,A,1\n2026-01-06,B,\n', 'p.csv')
  ).toThrow('line 3: no amount')
  expect(() => parseGeneric('Date,Details,Debit,Credit\n2026-01-05,A,,\n', 'p.csv')).toThrow(
    'line 2: no amount'
  )
  expect(() => parseGeneric('Date,Details,Amount\n2026-01-05,A,12.3.4\n', 'p.csv')).toThrow(
    'line 2: bad amount "12.3.4"'
  )
  expect(() => parseGeneric('Date,Details,Amount\n2026-01-05,A,(-5)\n', 'p.csv')).toThrow(
    /line 2: bad amount/
  )
  expect(() => parseGeneric('Date,Details,Debit,Credit\n2026-01-05,A,-5.00,\n', 'p.csv')).toThrow(
    /line 2: a negative debit or credit/
  )
})

test('blank rows are skipped and a header-only file has no rows', () => {
  expect(parseGeneric('Date,Description,Amount\n', 'e.csv')).toEqual([])
  const rows = parseGeneric('Date,Description,Amount\n\n,,\n2026-01-05,A,-1\n', 'e.csv')
  expect(rows).toHaveLength(1)
})

test('the header needs a date, a description and a money column', () => {
  expect(genericColumns(['Date', 'Description', 'Amount'])).toMatchObject({ ok: true })
  expect(genericColumns(['When', 'Description', 'Debit'])).toEqual({
    ok: false,
    missing: ['date', 'amount'],
  })
  expect(genericColumns(['Date', 'Amount'])).toEqual({ ok: false, missing: ['description'] })

  expect(() => detectUpload({ filename: 'odd.csv', text: 'When,What,Total\n1,2,3\n' })).toThrow(
    /^odd\.csv: not a known export format; a generic CSV needs a date column, a description column and an amount column/
  )
  // A debit column alone is not enough.
  expect(() =>
    detectUpload({ filename: 'half.csv', text: 'Date,Description,Debit\n2026-01-05,A,1\n' })
  ).toThrow(/^half\.csv: not a known export format/)
})

test('an unknown header with the generic columns is read as a generic CSV, keyed by file name', () => {
  const upload = detectUpload({
    filename: 'exports/My Sample-Bank.CSV',
    text: 'Posting Date,Merchant,Amount\n2026-01-05,Sample Cafe,-4.50\n',
  })
  expect(upload.source).toBe('generic_csv')
  expect(upload.role).toBe('ledger')
  expect(upload.filename).toBe('My Sample-Bank.CSV')
  expect(upload.rows[0]!.sourceKey).toBe('my sample bank')

  // A parse error names the file.
  expect(() =>
    detectUpload({ filename: 'bad.csv', text: 'Date,Payee,Amount\n03/04/2026,A,-1\n' })
  ).toThrow(/^bad\.csv: line 2: cannot tell/)
})

test('known formats are still detected as themselves', () => {
  const monarch =
    'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id\r\n' +
    '2025-02-03,Sample Cafe,Coffee,Test Card,SAMPLE CAFE,,-4.50,,,,,,false,id-1\r\n'
  expect(detectUpload({ filename: 'm.csv', text: monarch }).source).toBe('monarch')
  expect(
    detectUpload({
      filename: 'v.csv',
      text: '"Date","Description","Debit","Credit",""\n"2025-02-03","SAMPLE SHOP","12.00","","4500********0000"\n',
    }).source
  ).toBe('cibc_visa')
  expect(
    detectUpload({
      filename: 'c.csv',
      text: 'Date,Transaction,Debit,Credit\n2025-02-03,SAMPLE PAYROLL,,100.00\n',
    }).source
  ).toBe('cibc_chequing')
})

// Mapping a key to an account: made-up rows in memory, nothing connects.
const setup = (aliases: Row[] = []) =>
  fakeTables({
    account: [
      { id: 'acc-1', userId: 'u1', name: 'Sample chequing' },
      { id: 'acc-2', userId: 'u1', name: 'Sample card' },
      { id: 'acc-9', userId: 'u2', name: 'Someone else' },
    ],
    accountAlias: aliases,
  })

test('alias input is validated before anything is written', () => {
  const ok = { source: 'generic_csv', key: 'my sample bank', accountId: 'acc-1' }
  expect(parseAccountAliasInput(ok)).toEqual(ok)
  for (const bad of [
    { ...ok, source: 'other' },
    { ...ok, key: '' },
    { ...ok, key: 'k'.repeat(256) },
    { ...ok, accountId: '' },
    { ...ok, userId: 'u2' },
    { source: 'generic_csv', key: 'x' },
    null,
  ]) {
    expect(parseAccountAliasInput(bad)).toBeNull()
  }
})

test('mapping creates the alias, then moves it, with an audit row each time', async () => {
  const db = setup()
  const first = await setAccountAlias(
    'u1',
    { source: 'generic_csv', key: 'my sample bank', accountId: 'acc-1' },
    'web'
  )
  expect(first).toMatchObject({ ok: true, alias: { accountName: 'Sample chequing' } })
  expect(db.accountAlias).toHaveLength(1)
  expect(db.accountAlias[0]).toMatchObject({
    userId: 'u1',
    source: 'generic_csv',
    key: 'my sample bank',
    accountId: 'acc-1',
  })

  const second = await setAccountAlias(
    'u1',
    { source: 'generic_csv', key: 'my sample bank', accountId: 'acc-2' },
    'web'
  )
  expect(second.ok).toBe(true)
  expect(db.accountAlias).toHaveLength(1)
  expect(db.accountAlias[0]!.accountId).toBe('acc-2')

  expect(db.auditLog).toHaveLength(2)
  expect(db.auditLog[1]).toMatchObject({
    userId: 'u1',
    actor: 'web',
    tool: 'map_import_account',
    entityType: 'account_alias',
    before: { accountId: 'acc-1' },
    after: { accountId: 'acc-2' },
  })
})

test("another user's account, or bad input, maps nothing", async () => {
  const db = setup()
  expect(
    await setAccountAlias('u1', { source: 'generic_csv', key: 'k', accountId: 'acc-9' }, 'web')
  ).toMatchObject({ ok: false, code: 'NOT_FOUND' })
  expect(
    await setAccountAlias('u1', { source: 'generic_csv', key: '', accountId: 'acc-1' }, 'web')
  ).toMatchObject({ ok: false, code: 'INVALID' })
  expect(db.accountAlias).toHaveLength(0)
  expect(db.auditLog).toHaveLength(0)
})

test('an amount that could be read two ways is refused, never guessed', () => {
  const file = (amount: string) => `Date,Payee,Amount\n2026-01-05,Shop,"${amount}"\n`
  expect(() => parseGeneric(file('-12,34'), 'a.csv')).toThrow('bad amount')
  expect(() => parseGeneric(file('-1.234,56'), 'a.csv')).toThrow('bad amount')
  expect(() => parseGeneric(file('-12.345'), 'a.csv')).toThrow('bad amount')
  expect(parseGeneric(file('-1,234.56'), 'a.csv')[0]!.amount.toFixed(2)).toBe('-1234.56')
  expect(parseGeneric(file('(1,234.56)'), 'a.csv')[0]!.amount.toFixed(2)).toBe('-1234.56')
})

test('unsigned amounts beside a type column are refused', () => {
  const csv = 'Date,Description,Amount,Type\n2026-01-05,Shop,12.34,DEBIT\n'
  expect(() => parseGeneric(csv, 'a.csv')).toThrow('amounts are not signed')
})

test('a row with both a debit and a credit is refused', () => {
  const csv = 'Date,Description,Debit,Credit\n2026-01-05,Shop,5.00,7.00\n'
  expect(() => parseGeneric(csv, 'a.csv')).toThrow('both a debit and a credit')
})

test("a CIBC-shaped header is read as that bank's only when its account is already mapped", () => {
  const csv = 'Date,Description,Debit,Credit,Balance\n2026-01-05,Shop,5.00,,100.00\n'
  const file = { filename: 'credit-union.csv', text: csv }
  // The folder import and older callers: unchanged.
  expect(detectUpload(file).source).toBe('cibc_visa')
  const unmapped = detectUpload(file, { fixedKeyMapped: () => false })
  expect(unmapped.source).toBe('generic_csv')
  expect(unmapped.rows[0]!.sourceKey).toBe('credit union')
  expect(unmapped.rows[0]!.amount.toFixed(2)).toBe('-5.00')
  expect(detectUpload(file, { fixedKeyMapped: () => true }).source).toBe('cibc_visa')
})
