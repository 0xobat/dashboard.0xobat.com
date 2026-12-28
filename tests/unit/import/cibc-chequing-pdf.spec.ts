import { test, expect } from '@playwright/test'
import {
  CibcStatementError,
  parseCibcStatement,
  parseCibcStatementText,
} from '../../../lib/import/parsers/cibc-chequing-pdf'

/**
 * Synthetic `pdftotext -layout` output in the real statement's shape. All
 * names and figures are made up. Column positions differ per page, as they do
 * in real statements, and amounts are right-aligned to their header.
 */

interface Layout {
  indent: number
  desc: number
  wEnd: number
  dEnd: number
  bEnd: number
}

const PAGE_ONE: Layout = { indent: 0, desc: 14, wEnd: 71, dEnd: 90, bEnd: 117 }
const PAGE_TWO: Layout = { indent: 1, desc: 15, wEnd: 64, dEnd: 79, bEnd: 105 }

function place(line: string, text: string, at: number): string {
  const padded = line.padEnd(at, ' ')
  return padded.slice(0, at) + text + padded.slice(at + text.length)
}

const rightAt = (line: string, text: string, end: number) => place(line, text, end - text.length)

function header(l: Layout): string {
  let line = place('', 'Date', l.indent)
  line = place(line, 'Description', l.desc)
  line = rightAt(line, 'Withdrawals ($)', l.wEnd)
  line = rightAt(line, 'Deposits ($)', l.dEnd)
  return rightAt(line, 'Balance ($)', l.bEnd)
}

function row(
  l: Layout,
  r: { date?: string; desc: string; w?: string; d?: string; bal?: string }
): string {
  let line = r.date ? place('', r.date, l.indent) : ''
  line = place(line, r.desc, l.desc)
  if (r.w) line = rightAt(line, r.w, l.wEnd)
  if (r.d) line = rightAt(line, r.d, l.dEnd)
  if (r.bal) line = rightAt(line, r.bal, l.bEnd)
  return line
}

const more = (l: Layout, text: string) => place('', text, l.desc)

function summary(o: { opening: string; w: string; d: string; closing: string }): string[] {
  return [
    'CIBC Account Statement',
    '',
    'MR TEST PERSON                                                        For Mar 1 to Mar 31, 2025',
    '                                                                              Account number',
    '                                                                              00-00000',
    'Account summary                                                    Contact information',
    `Opening balance on Mar 1, 2025                                    ${o.opening}      1 800 000 0000`,
    '                                                                 Contact us by phone',
    `Withdrawals                                      -                ${o.w}`,
    `Deposits                                         +                ${o.d}      general inquiries,`,
    `                                                 =                ${o.closing}      24 hours a day.`,
    'Closing balance on Mar 31, 2025',
    '',
    'Transaction details',
  ]
}

function pageBreak(): string[] {
  return [
    '                                                                                  (continued on next page)',
    '',
    '00000E PER-0000/00                                                                     Page 1 of 2',
    '\f CIBC Account Statement                                          Mar 1 to Mar 31, 2025',
    '                                                                 Account number: 00-00000',
    '',
    'Transaction details (continued)',
  ]
}

/** Opening 1,000.00; out 1,250.25 + 4.75 + 2.10; in 2,000.00; closing 1,742.90. */
function statement(): string {
  return [
    ...summary({ opening: '$1,000.00', w: '1,257.10', d: '2,000.00', closing: '$1,742.90' }),
    header(PAGE_ONE),
    row(PAGE_ONE, { date: 'Mar 1', desc: 'Opening balance', bal: '$1,000.00' }),
    row(PAGE_ONE, {
      date: 'Mar 3',
      desc: 'E-TRANSFER        000000000001',
      d: '2,000.00',
      bal: '3,000.00',
    }),
    more(PAGE_ONE, 'Test Sender'),
    row(PAGE_ONE, { desc: 'PREAUTHORIZED DEBIT', w: '1,250.25', bal: '1,749.75' }),
    more(PAGE_ONE, '000000000000000'),
    more(PAGE_ONE, 'SAMPLE LENDER CORP'),
    ...pageBreak(),
    header(PAGE_TWO),
    row(PAGE_TWO, { date: 'Mar 3', desc: 'Balance forward', bal: '$1,749.75' }),
    row(PAGE_TWO, {
      date: 'Mar 9',
      desc: 'INTL VISA DEBIT RETAIL PURCHASE',
      w: '4.75',
      bal: '1,745.00',
    }),
    more(PAGE_TWO, 'SAMPLE CAFE'),
    more(PAGE_TWO, '3.50 USD @ 1.35714'),
    row(PAGE_TWO, { date: 'Mar 31', desc: 'SERVICE CHARGE', w: '2.10', bal: '1,742.90' }),
    more(PAGE_TWO, 'CAPPED MONTHLY FEE$2.10'),
    row(PAGE_TWO, { desc: 'Closing balance', bal: '$1,742.90' }),
    '',
    'Important: This statement will be considered correct if you do not report errors',
    'within 30 days. Fees of $5.00 may apply.',
  ].join('\n')
}

test('parses rows across pages with moving columns and carried dates', () => {
  const s = parseCibcStatement(statement())
  expect(s.periodStart).toBe('2025-03-01')
  expect(s.periodEnd).toBe('2025-03-31')
  expect(s.openingBalance.toFixed(2)).toBe('1000.00')
  expect(s.closingBalance.toFixed(2)).toBe('1742.90')
  expect(s.withdrawals.toFixed(2)).toBe('1257.10')
  expect(s.deposits.toFixed(2)).toBe('2000.00')

  expect(
    s.rows.map((r) => [
      r.date,
      r.amount.toFixed(2),
      r.runningBalance?.toFixed(2),
      r.sourceKey,
      r.pending,
    ])
  ).toEqual([
    ['2025-03-03', '2000.00', '3000.00', 'cibc-chequing', false],
    ['2025-03-03', '-1250.25', '1749.75', 'cibc-chequing', false],
    ['2025-03-09', '-4.75', '1745.00', 'cibc-chequing', false],
    ['2025-03-31', '-2.10', '1742.90', 'cibc-chequing', false],
  ])
})

test('joins continuation lines and ignores amounts inside the description', () => {
  const rows = parseCibcStatementText(statement())
  expect(rows[0]!.originalDescription).toBe('E-TRANSFER 000000000001 Test Sender')
  expect(rows[0]!.description).toBe('Test Sender')
  expect(rows[1]!.originalDescription).toBe(
    'PREAUTHORIZED DEBIT 000000000000000 SAMPLE LENDER CORP'
  )
  expect(rows[1]!.description).toBe('SAMPLE LENDER CORP')
  expect(rows[2]!.originalDescription).toBe(
    'INTL VISA DEBIT RETAIL PURCHASE SAMPLE CAFE 3.50 USD @ 1.35714'
  )
  expect(rows[2]!.amount.toFixed(2)).toBe('-4.75')
  expect(rows[3]!.originalDescription).toBe('SERVICE CHARGE CAPPED MONTHLY FEE$2.10')
})

test('a row that only shows a balance change takes the difference as its amount', () => {
  const text = [
    ...summary({ opening: '$100.00', w: '0.00', d: '25.00', closing: '$125.00' }),
    header(PAGE_ONE),
    row(PAGE_ONE, { date: 'Mar 1', desc: 'Opening balance', bal: '$100.00' }),
    row(PAGE_ONE, { date: 'Mar 5', desc: 'CREDIT MEMO', bal: '125.00' }),
    more(PAGE_ONE, 'ADJUSTMENT'),
    row(PAGE_ONE, { desc: 'Closing balance', bal: '$125.00' }),
  ].join('\n')
  const rows = parseCibcStatementText(text)
  expect(rows).toHaveLength(1)
  expect(rows[0]!.amount.toFixed(2)).toBe('25.00')
  expect(rows[0]!.description).toBe('ADJUSTMENT')
})

test('a row without a printed balance is checked at the next printed balance', () => {
  const text = [
    ...summary({ opening: '$100.00', w: '30.00', d: '0.00', closing: '$70.00' }),
    header(PAGE_ONE),
    row(PAGE_ONE, { date: 'Mar 1', desc: 'Opening balance', bal: '$100.00' }),
    row(PAGE_ONE, { date: 'Mar 5', desc: 'ATM WITHDRAWAL', w: '10.00' }),
    row(PAGE_ONE, { desc: 'ATM WITHDRAWAL', w: '20.00', bal: '70.00' }),
    row(PAGE_ONE, { desc: 'Closing balance', bal: '$70.00' }),
  ].join('\n')
  const rows = parseCibcStatementText(text)
  expect(rows.map((r) => [r.amount.toFixed(2), r.runningBalance?.toFixed(2)])).toEqual([
    ['-10.00', '90.00'],
    ['-20.00', '70.00'],
  ])
})

test('a broken running balance throws with the line that broke it', () => {
  const text = statement().replace(/1,745\.00/, '1,746.00')
  expect(() => parseCibcStatement(text)).toThrow(CibcStatementError)
  expect(() => parseCibcStatement(text)).toThrow(/Running balance.*INTL VISA DEBIT RETAIL PURCHASE/)
})

test('column totals that disagree with the summary throw', () => {
  const text = statement().replace(/(Deposits\s+\+\s+)2,000\.00/, '$12,000.01')
  expect(() => parseCibcStatement(text)).toThrow(/Deposits column does not sum/)
})

test('a missing closing balance row throws', () => {
  const text = statement().replace(/^.*Closing balance\s+\$1,742\.90$/m, '')
  expect(() => parseCibcStatement(text)).toThrow(/No closing balance row/)
})

test('a period running December to January dates the December rows in the prior year', () => {
  const text = [
    ...summary({ opening: '$50.00', w: '5.00', d: '0.00', closing: '$45.00' }).map((l) =>
      l
        .replace('For Mar 1 to Mar 31, 2025', 'For Dec 15 to Jan 14, 2026')
        .replace(/on Mar \d+, 2025/, 'on Dec 15, 2025')
    ),
    header(PAGE_ONE),
    row(PAGE_ONE, { date: 'Dec 15', desc: 'Opening balance', bal: '$50.00' }),
    row(PAGE_ONE, { date: 'Dec 20', desc: 'SERVICE CHARGE', w: '2.00', bal: '48.00' }),
    row(PAGE_ONE, { date: 'Jan 2', desc: 'SERVICE CHARGE', w: '3.00', bal: '45.00' }),
    row(PAGE_ONE, { desc: 'Closing balance', bal: '$45.00' }),
  ].join('\n')
  const s = parseCibcStatement(text)
  expect(s.periodStart).toBe('2025-12-15')
  expect(s.periodEnd).toBe('2026-01-14')
  expect(s.rows.map((r) => r.date)).toEqual(['2025-12-20', '2026-01-02'])
})
