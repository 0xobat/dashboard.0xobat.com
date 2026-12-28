import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import {
  cardMonthEnds,
  postedLedger,
  cibcSeries,
  deriveOwedBalances,
  differingMonths,
  monthEnd,
  monthEndBalances,
  owedAt,
  pdfMonthValues,
  statementsFromAutopay,
  openFromMonth,
  proposeRow,
  sumBalances,
  wealthsimpleSeries,
} from '../../../lib/import/net-worth'
import type { ParsedRow } from '../../../lib/import/parsers/types'
import type { CibcStatement } from '../../../lib/import/parsers/cibc-chequing-pdf'
import type { WealthsimpleStatementValue } from '../../../lib/import/parsers/wealthsimple-pdf'

// Synthetic figures only.
const D = (v: string) => new Prisma.Decimal(v)

function row(date: string, amount: string, balance: string): ParsedRow {
  return {
    sourceKey: 'TEST',
    date,
    amount: D(amount),
    description: 'x',
    originalDescription: 'x',
    pending: false,
    runningBalance: D(balance),
  }
}

const plain = (m: Map<string, Prisma.Decimal>) =>
  Object.fromEntries([...m].map(([k, v]) => [k, v.toFixed(2)]))

test('monthEnd handles leap years and December', () => {
  expect(monthEnd('2024-02')).toBe('2024-02-29')
  expect(monthEnd('2025-02')).toBe('2025-02-28')
  expect(monthEnd('2025-12')).toBe('2025-12-31')
})

test('wealthsimple: file closing per month, carried across months without a statement', () => {
  const files = [
    // Out of file order on purpose: the series sorts by month.
    { month: '2025-03', rows: [row('2025-03-05', '-20', '80'), row('2025-03-20', '5', '85')] },
    { month: '2025-01', rows: [row('2025-01-10', '100', '100')] },
  ]
  const series = wealthsimpleSeries(files, '2024-01-01', '2025-05-31')
  const months = ['2024-12', '2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06']
  expect(plain(monthEndBalances(series, months))).toEqual({
    '2025-01': '100.00',
    '2025-02': '100.00',
    '2025-03': '85.00',
    '2025-04': '85.00',
    '2025-05': '85.00',
  })
})

test('wealthsimple: a non-zero opening balance answers the months before the first file', () => {
  const files = [{ month: '2025-03', rows: [row('2025-03-02', '-10', '40')] }]
  const series = wealthsimpleSeries(files, '2025-01-01', '2025-03-31')
  expect(plain(monthEndBalances(series, ['2025-01', '2025-02', '2025-03']))).toEqual({
    '2025-01': '50.00',
    '2025-02': '50.00',
    '2025-03': '40.00',
  })
})

test('an opening balance before the first file keeps the earlier months open', () => {
  // March opens at 50, the export starts in January: January and February are known.
  const files = [{ month: '2025-03', rows: [row('2025-03-02', '-10', '40')] }]
  const months = ['2025-01', '2025-02', '2025-03']
  const statement = monthEndBalances(wealthsimpleSeries(files, '2025-01-01', '2025-03-31'), months)
  const openFrom = openFromMonth(['2025-03', null, '2025-03'], [null, statement])
  expect(openFrom).toBe('2025-01')
  expect(proposeRow(months, { statement, snapshots: new Map(), openFrom })).toEqual([
    { value: '50.00', source: 'statement' },
    { value: '50.00', source: 'statement' },
    { value: '40.00', source: 'statement' },
  ])
  // A zero opening: the account did not exist before its first file.
  const fresh = [{ month: '2025-03', rows: [row('2025-03-02', '40', '40')] }]
  const freshStatement = monthEndBalances(
    wealthsimpleSeries(fresh, '2025-01-01', '2025-03-31'),
    months
  )
  expect(openFromMonth(['2025-03'], [freshStatement])).toBe('2025-03')
})

test('a zero balance before the first file does not open the account early', () => {
  // A statement opening at zero answers the month before it with 0.00.
  const statement = new Map([
    ['2025-02', D('0')],
    ['2025-03', D('40')],
  ])
  expect(openFromMonth(['2025-03'], [statement])).toBe('2025-03')
  // A non-zero month before it still does, and a zero after it is kept.
  const earlier = new Map([
    ['2025-01', D('25')],
    ['2025-02', D('0')],
    ['2025-03', D('40')],
  ])
  expect(openFromMonth(['2025-03'], [earlier])).toBe('2025-01')
})

test('wealthsimple: last row in file order is the closing, even when dates are out of order', () => {
  const files = [
    { month: '2025-04', rows: [row('2025-04-09', '-5', '95'), row('2025-04-08', '-5', '90')] },
  ]
  const series = wealthsimpleSeries(files, '2025-04-01', '2025-04-30')
  expect(plain(monthEndBalances(series, ['2025-04']))).toEqual({ '2025-04': '90.00' })
})

test('cibc: last running balance on or before month end, nothing outside the statements', () => {
  const statement = (
    periodStart: string,
    periodEnd: string,
    opening: string,
    closing: string,
    rows: ParsedRow[]
  ): CibcStatement => ({
    periodStart,
    periodEnd,
    openingBalance: D(opening),
    closingBalance: D(closing),
    withdrawals: D('0'),
    deposits: D('0'),
    rows,
  })
  const series = cibcSeries([
    statement('2025-02-01', '2025-02-28', '30', '45', [row('2025-02-14', '15', '45')]),
    statement('2025-01-15', '2025-01-31', '0', '30', [
      row('2025-01-15', '50', '50'),
      row('2025-01-31', '-20', '30'),
    ]),
  ])!
  expect(plain(monthEndBalances(series, ['2024-12', '2025-01', '2025-02', '2025-03']))).toEqual({
    '2025-01': '30.00',
    '2025-02': '45.00',
  })
  expect(cibcSeries([])).toBeNull()
})

test('sumBalances adds parts only where every part has the month', () => {
  const a = new Map([
    ['2025-01', D('10')],
    ['2025-02', D('11')],
  ])
  const b = new Map([['2025-02', D('-1.5')]])
  expect(plain(sumBalances([a, b], ['2025-01', '2025-02']))).toEqual({ '2025-02': '9.50' })
})

test('proposeRow prefers the statement, then the snapshot, then blank; zero is a value', () => {
  const months = ['2025-01', '2025-02', '2025-03']
  const statement = new Map([['2025-01', D('0')]])
  const snapshots = new Map([
    ['2025-01', D('7')],
    ['2025-02', D('12.3')],
  ])
  expect(proposeRow(months, { statement, snapshots })).toEqual([
    { value: '0.00', source: 'statement' },
    { value: '12.30', source: 'snapshot' },
    { value: '', source: '' },
  ])
  expect(proposeRow(months, { snapshots: new Map() })).toEqual([
    { value: '', source: '' },
    { value: '', source: '' },
    { value: '', source: '' },
  ])
})

test('proposeRow: pdf over statement over derived over snapshot', () => {
  const months = ['2025-01', '2025-02', '2025-03', '2025-04']
  expect(
    proposeRow(months, {
      pdf: new Map([['2025-01', D('1')]]),
      statement: new Map([
        ['2025-01', D('2')],
        ['2025-02', D('2')],
      ]),
      derived: new Map([
        ['2025-02', D('3')],
        ['2025-03', D('3')],
      ]),
      snapshots: new Map([
        ['2025-03', D('4')],
        ['2025-04', D('4')],
      ]),
    }).map((c) => c.source)
  ).toEqual(['pdf', 'statement', 'derived', 'snapshot'])
})

test('proposeRow: blank before the account opened and after it closed, whatever else is known', () => {
  const months = ['2025-01', '2025-02', '2025-03', '2025-04']
  const snapshots = new Map(months.map((m) => [m, D('5')]))
  expect(
    proposeRow(months, {
      pdf: new Map([['2025-02', D('1')]]),
      snapshots,
      openFrom: '2025-02',
      closedAfter: '2025-03',
    })
  ).toEqual([
    { value: '', source: 'not-open' },
    { value: '1.00', source: 'pdf' },
    { value: '5.00', source: 'snapshot' },
    { value: '', source: 'closed' },
  ])
})

const pdf = (
  month: string,
  kind: WealthsimpleStatementValue['kind'],
  value: string,
  periodStart = `${month}-01`,
  periodEnd = monthEnd(month)
): WealthsimpleStatementValue => ({
  accountNumber: 'TEST',
  month,
  kind,
  value: D(value),
  periodStart,
  periodEnd,
})

test('pdfMonthValues: one value per month, preferring brokerage, disagreements listed', () => {
  const { values, disagreements } = pdfMonthValues(
    [
      pdf('2025-01', 'CASH', '10'),
      pdf('2025-01', 'BROKERAGE', '10'),
      pdf('2025-02', 'CASH', '9'),
      pdf('2025-02', 'BROKERAGE', '11'),
      pdf('2025-03', 'PERFORMANCE', '12'),
    ],
    ['2025-01', '2025-02', '2025-03', '2025-04']
  )
  expect(plain(values)).toEqual({ '2025-01': '10.00', '2025-02': '11.00', '2025-03': '12.00' })
  expect(disagreements.map((d) => [d.month, d.chosen.kind, d.other.kind])).toEqual([
    ['2025-02', 'BROKERAGE', 'CASH'],
  ])
})

const L = (date: string, amount: string) => ({ date, amount: D(amount) })

test('owedAt: back undoes rows after the date, forward applies rows up to it', () => {
  const rows = [L('2025-01-10', '-20'), L('2025-01-20', '50'), L('2025-02-05', '-5')]
  const anchor = { date: '2025-01-31', owed: D('100') }
  expect(owedAt(anchor, rows, '2025-01-31').toFixed(2)).toBe('100.00')
  // Before the payment on the 20th the card owed 50 more; before the purchase on the 10th, 20 less.
  expect(owedAt(anchor, rows, '2025-01-15').toFixed(2)).toBe('150.00')
  expect(owedAt(anchor, rows, '2025-01-05').toFixed(2)).toBe('130.00')
  expect(owedAt(anchor, rows, '2025-02-28').toFixed(2)).toBe('105.00')
})

test('cardMonthEnds: rolled forward from the previous statement, checked against the next', () => {
  const statements = [
    pdf('2025-02', 'CREDIT_CARD', '100', '2025-01-15', '2025-02-14'),
    pdf('2025-03', 'CREDIT_CARD', '40', '2025-02-15', '2025-03-14'),
  ]
  const rows = [
    L('2025-02-01', '-30'), // after January's month end, inside the first period
    L('2025-02-20', '100'), // payment
    L('2025-03-10', '-40'),
  ]
  const { values, checks } = cardMonthEnds(statements, rows, [
    '2024-12',
    '2025-01',
    '2025-02',
    '2025-03',
  ])
  // Jan 31: no statement before it; the February one owed 100, less the purchase on 1 Feb.
  // Feb 28: the February statement owed 100, less the payment on 20 Feb; the
  // March statement rolled back past the purchase on 10 Mar agrees.
  // Mar 31: the March statement rolled forward with nothing after it.
  expect(plain(values)).toEqual({ '2025-01': '70.00', '2025-02': '0.00', '2025-03': '40.00' })
  expect(checks).toEqual([])
})

test('cardMonthEnds: a charge made before a close but posted after it rolls into that month', () => {
  // Made 14 Jan, posted 16 Jan: not on the statement closing 15 Jan.
  const statements = [
    pdf('2025-01', 'CREDIT_CARD', '100', '2024-12-16', '2025-01-15'),
    pdf('2025-02', 'CREDIT_CARD', '130', '2025-01-16', '2025-02-15'),
  ]
  const ledger = [L('2025-01-14', '-30')]
  const exportRows = [{ date: '2025-01-14', postedDate: '2025-01-16', amount: D('-30') }]
  const byTransactionDate = cardMonthEnds(statements, ledger, ['2025-01'])
  expect(plain(byTransactionDate.values)).toEqual({ '2025-01': '100.00' })
  const byPostDate = cardMonthEnds(statements, postedLedger(ledger, exportRows), ['2025-01'])
  expect(plain(byPostDate.values)).toEqual({ '2025-01': '130.00' })
  expect(byPostDate.checks).toEqual([])
})

test('postedLedger: each export row dates one ledger row; unmatched rows keep their date', () => {
  const ledger = [L('2025-01-14', '-30'), L('2025-01-14', '-30'), L('2025-03-01', '-5')]
  const exportRows = [{ date: '2025-01-14', postedDate: '2025-01-16', amount: D('-30') }]
  expect(postedLedger(ledger, exportRows).map((r) => r.date)).toEqual([
    '2025-01-16',
    '2025-01-14',
    '2025-03-01',
  ])
})

test('cardMonthEnds: a ledger that does not bridge two statements is reported', () => {
  const statements = [
    pdf('2025-02', 'CREDIT_CARD', '100', '2025-01-15', '2025-02-14'),
    pdf('2025-03', 'CREDIT_CARD', '90', '2025-02-15', '2025-03-14'),
  ]
  const { values, checks } = cardMonthEnds(statements, [], ['2025-02'])
  expect(plain(values)).toEqual({ '2025-02': '100.00' })
  expect(checks.map((c) => [c.month, c.fromPrevious.toFixed(2), c.fromNext.toFixed(2)])).toEqual([
    ['2025-02', '100.00', '90.00'],
  ])
})

test('deriveOwedBalances: every month end the ledger reaches', () => {
  const rows = [L('2025-01-05', '-10'), L('2025-02-10', '-20'), L('2025-03-01', '25')]
  const got = deriveOwedBalances({ date: '2025-03-15', owed: D('5') }, rows, '2025-01-01', [
    '2024-11',
    '2024-12',
    '2025-01',
    '2025-02',
    '2025-03',
  ])
  // Owed 5 now; before the payment 30; before the February purchase 10; before January's 0.
  expect(plain(got)).toEqual({
    '2024-12': '0.00',
    '2025-01': '10.00',
    '2025-02': '30.00',
    '2025-03': '5.00',
  })
})

test('differingMonths: only months both answer', () => {
  const a = new Map([
    ['2025-01', D('1')],
    ['2025-02', D('2')],
    ['2025-03', D('3')],
  ])
  const b = new Map([
    ['2025-02', D('2')],
    ['2025-03', D('4')],
  ])
  expect(differingMonths(a, b).map((d) => d.month)).toEqual(['2025-03'])
})

const P = (posted: string, amount: string, date = posted) => ({
  date,
  postedDate: posted,
  amount: D(amount),
})

test('statementsFromAutopay: the starting balance every autopay agrees on', () => {
  // Three periods closing on the 5th; each autopay pays the previous statement.
  const periods = [
    { rows: [P('2099-01-06', '-30'), P('2099-02-05', '-20')] }, // owes start + 50
    { rows: [P('2099-02-26', '70'), P('2099-03-01', '-40'), P('2099-03-05', '-5')] },
    { rows: [P('2099-03-26', '45'), P('2099-04-02', '-10', '2099-03-31')] },
  ]
  const chain = statementsFromAutopay(periods, 'CARD')!
  // Start 20: first statement 70 (paid 26 Feb), second 45 (paid 26 Mar), third 10.
  expect(chain.statements.map((s) => [s.periodStart, s.periodEnd, s.value.toFixed(2)])).toEqual([
    ['2099-01-06', '2099-02-05', '70.00'],
    ['2099-02-06', '2099-03-05', '45.00'],
    ['2099-03-06', '2099-04-02', '10.00'],
  ])
  expect(chain.matched).toBe(2)
  expect(chain.unmatched).toEqual([])
})

test('statementsFromAutopay: one payment is not enough to fix the chain', () => {
  const periods = [{ rows: [P('2099-01-06', '-30'), P('2099-01-26', '30')] }]
  expect(statementsFromAutopay(periods, 'CARD')).toBeNull()
})
