import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import {
  WealthsimpleStatementError,
  isWealthsimpleStatementPdf,
  parseWealthsimpleStatementText,
  pickStatementValue,
  type WealthsimpleStatementValue,
} from '../../../lib/import/parsers/wealthsimple-pdf'

/**
 * Synthetic `pdftotext -layout` output in the shape of the real statements.
 * Account numbers, names and figures are all made up.
 */

function brokerage(account: string, period: string, total: string, cash = total): string {
  return [
    '                                                                     1/4',
    '                         ORDER EXECUTION ONLY ACCOUNT',
    '                         All figures in $CAD unless otherwise specified',
    '',
    '                              Account No.                Owner              Statement Period',
    `                           ${account}CAD             Test Person          ${period}`,
    '',
    '                                                   Test Account',
    '                                             Market Value   % of Market    Book Cost',
    `      Test Person              Cash                ${cash}          100.00       ${cash}`,
    '      1 Example Street         Canadian Equities and       $0.00         0.00       $0.00',
    `                               Total Portfolio          ${total}           100.00      ${total}`,
    '',
    '    Portfolio Cash',
    `    Closing Cash Balance             ${cash}`,
  ].join('\n')
}

function cash(
  period: string,
  open: string,
  close: string,
  header = 'SEP 1 BALANCE      SEP 30 BALANCE'
): string {
  return [
    '                                                          Chequing monthly statement',
    `Wealthsimple                                                        ${period}`,
    '',
    ' Test Person',
    ' Account number: 00000000',
    '',
    `       Your monthly summary                       ${header}`,
    '',
    '',
    `                                                  ${open}                   ${close}`,
    '',
    'Activity',
    'DATE        POSTED DATE   DESCRIPTION                     AMOUNT (CAD)    BALANCE (CAD)',
    '2099-09-01  2099-09-01    Interest earned                        $0.10        $10.10',
  ].join('\n')
}

function card(period: string, owed: string): string {
  return [
    '                                                    Credit card statement',
    `Wealthsimple                                        ${period}`,
    '                                                    0000 00** **** 0000',
    '      STATEMENT BAL ANCE                         PAYMENT DUE DATE',
    `      ${owed}                                     Oct 06, 2099`,
    '      Statement date      September 15, 2099     Minimum payment     $10.00',
    'Account summary',
    '      Previous balance                                               $5.00',
    '      - Payments              $5.00              + Purchases         $7.00',
    `      New balance                                                    ${owed}`,
  ].join('\n')
}

test('recognises statement file names', () => {
  expect(isWealthsimpleStatementPdf('TEST0001CAD_2099-09_BROKERAGE.pdf')).toBe(true)
  expect(isWealthsimpleStatementPdf('/x/y/TEST0001CAD_2099-09_CREDIT_CARD.pdf')).toBe(true)
  expect(isWealthsimpleStatementPdf('onlineStatement_2099-09-30.pdf')).toBe(false)
  expect(isWealthsimpleStatementPdf('TEST0001CAD_2099-09_OTHER.pdf')).toBe(false)
})

test('brokerage: total portfolio market value and the calendar month', () => {
  const v = parseWealthsimpleStatementText(
    brokerage('TEST0001', '2099-09-01 - 2099-09-30', '$1,234.56', '$34.56'),
    'TEST0001CAD_2099-09_BROKERAGE.pdf'
  )
  expect(v.accountNumber).toBe('TEST0001')
  expect(v.month).toBe('2099-09')
  expect(v.kind).toBe('BROKERAGE')
  expect(v.value.toFixed(2)).toBe('1234.56')
  expect(v.periodStart).toBe('2099-09-01')
  expect(v.periodEnd).toBe('2099-09-30')
})

test('brokerage: negative totals in every printed form', () => {
  for (const printed of ['$-2,000.50', '-$2,000.50', '–$2,000.50']) {
    const v = parseWealthsimpleStatementText(
      brokerage('TEST0002', '2099-02-01 - 2099-02-28', printed),
      'TEST0002CAD_2099-02_BROKERAGE.pdf'
    )
    expect(v.value.toFixed(2)).toBe('-2000.50')
  }
})

test('brokerage: total on the line after its label', () => {
  const text = brokerage('TEST0003', '2099-01-01 - 2099-01-31', '$0.00').replace(
    /Total Portfolio\s+\$0\.00/,
    'Total Portfolio\n                                   $12.00'
  )
  const v = parseWealthsimpleStatementText(text, 'TEST0003CAD_2099-01_BROKERAGE.pdf')
  expect(v.value.toFixed(2)).toBe('12.00')
})

test('performance statements read like brokerage ones', () => {
  const v = parseWealthsimpleStatementText(
    brokerage('TEST0004', '2099-03-01 - 2099-03-31', '$500.00'),
    'TEST0004CAD_2099-03_PERFORMANCE.pdf'
  )
  expect(v.kind).toBe('PERFORMANCE')
  expect(v.value.toFixed(2)).toBe('500.00')
})

test('brokerage: refuses a different account number or month', () => {
  expect(() =>
    parseWealthsimpleStatementText(
      brokerage('OTHER0001', '2099-09-01 - 2099-09-30', '$1.00'),
      'TEST0001CAD_2099-09_BROKERAGE.pdf'
    )
  ).toThrow(WealthsimpleStatementError)
  expect(() =>
    parseWealthsimpleStatementText(
      brokerage('TEST0001', '2099-08-01 - 2099-08-31', '$1.00'),
      'TEST0001CAD_2099-09_BROKERAGE.pdf'
    )
  ).toThrow(/not the month/)
  expect(() =>
    parseWealthsimpleStatementText(
      brokerage('TEST0001', '2099-09-01 - 2099-09-30', '$1.00').replace(/Total Portfolio.*/, ''),
      'TEST0001CAD_2099-09_BROKERAGE.pdf'
    )
  ).toThrow(/Total Portfolio/)
})

test('cash: closing balance from the summary header', () => {
  const v = parseWealthsimpleStatementText(
    cash('Sep 1 - Sep 30, 2099', '$1,000.00', '$1,250.75'),
    'TEST0005CAD_2099-09_CASH.pdf'
  )
  expect(v.kind).toBe('CASH')
  expect(v.value.toFixed(2)).toBe('1250.75')
  expect(v.periodStart).toBe('2099-09-01')
  expect(v.periodEnd).toBe('2099-09-30')
})

test('cash: negative closing and a February period', () => {
  const v = parseWealthsimpleStatementText(
    cash('Feb 1 - Feb 28, 2099', '$5.00', '–$3.25', 'FEB 1 BALANCE      FEB 28 BALANCE'),
    'TEST0005CAD_2099-02_CASH.pdf'
  )
  expect(v.value.toFixed(2)).toBe('-3.25')
})

test('cash: refuses a summary without both balances', () => {
  expect(() =>
    parseWealthsimpleStatementText(
      cash('Sep 1 - Sep 30, 2099', '', '$1.00'),
      'TEST0005CAD_2099-09_CASH.pdf'
    )
  ).toThrow(/closing balance/)
})

test('credit card: new balance owed and a mid-month period', () => {
  const v = parseWealthsimpleStatementText(
    card('Aug 15 — Sep 14, 2099', '$1,111.11'),
    'TESTCARD1CAD_2099-09_CREDIT_CARD.pdf'
  )
  expect(v.kind).toBe('CREDIT_CARD')
  expect(v.value.toFixed(2)).toBe('1111.11')
  expect(v.periodStart).toBe('2099-08-15')
  expect(v.periodEnd).toBe('2099-09-14')
})

test('credit card: a period across the new year starts in the previous year', () => {
  const v = parseWealthsimpleStatementText(
    card('Dec 15 — Jan 14, 2099', '$0.00'),
    'TESTCARD1CAD_2099-01_CREDIT_CARD.pdf'
  )
  expect(v.periodStart).toBe('2098-12-15')
  expect(v.periodEnd).toBe('2099-01-14')
})

test('credit card: the period must end in the file month', () => {
  expect(() =>
    parseWealthsimpleStatementText(
      card('Jul 15 — Aug 14, 2099', '$1.00'),
      'TESTCARD1CAD_2099-09_CREDIT_CARD.pdf'
    )
  ).toThrow(/not in 2099-09/)
})

test('pick: brokerage over performance over cash, disagreements reported', () => {
  const v = (
    kind: WealthsimpleStatementValue['kind'],
    value: string
  ): WealthsimpleStatementValue => ({
    accountNumber: 'TEST0006',
    month: '2099-09',
    kind,
    value: new Prisma.Decimal(value),
    periodStart: '2099-09-01',
    periodEnd: '2099-09-30',
  })
  const same = pickStatementValue([v('CASH', '10.00'), v('BROKERAGE', '10.00')])!
  expect(same.chosen.kind).toBe('BROKERAGE')
  expect(same.disagreements).toEqual([])
  const differ = pickStatementValue([v('CASH', '10.00'), v('PERFORMANCE', '12.00')])!
  expect(differ.chosen.kind).toBe('PERFORMANCE')
  expect(differ.disagreements.map((d) => d.kind)).toEqual(['CASH'])
  expect(pickStatementValue([])).toBeNull()
})
