import { test, expect } from '@playwright/test'
import {
  debtOwed,
  guardrails,
  personalRunway,
  isChequingAccount,
  DEFAULT_GUARDRAIL_SETTINGS,
} from '../../lib/finance/guardrails'

test('zero fixed costs give no runway', () => {
  expect(personalRunway({ runwayCash: 5000, fixedByMonth: [] })).toEqual({
    months: null,
    avgFixed: 0,
  })
  expect(personalRunway({ runwayCash: 5000, fixedByMonth: [0, 0, 0] })).toEqual({
    months: null,
    avgFixed: 0,
  })
})

test('no runway account gives no runway, not zero months', () => {
  expect(personalRunway({ runwayCash: null, fixedByMonth: [900, 1000, 1100] })).toEqual({
    months: null,
    avgFixed: 1000,
  })
})

test('runway is cash over average fixed costs', () => {
  expect(personalRunway({ runwayCash: 6000, fixedByMonth: [900, 1000, 1100] })).toEqual({
    months: 6,
    avgFixed: 1000,
  })
})

const base = { avgFixed: 1000, settings: DEFAULT_GUARDRAIL_SETTINGS }

test('each guardrail passes at its boundary', () => {
  const out = guardrails({ ...base, runwayMonths: 6, chequingBalance: 1000, creditBalance: 0 })
  expect(out.map((g) => [g.key, g.pass])).toEqual([
    ['runway', true],
    ['chequing', true],
    ['credit', true],
  ])
  expect(out[1]!.threshold).toBe(1000)
})

test('each guardrail fails just past its boundary', () => {
  const out = guardrails({
    ...base,
    runwayMonths: 5.99,
    chequingBalance: 999.99,
    creditBalance: 0.01,
  })
  expect(out.map((g) => g.pass)).toEqual([false, false, false])
})

test('unanswerable checks are null and the credit check can be turned off', () => {
  const out = guardrails({
    ...base,
    avgFixed: 0,
    runwayMonths: null,
    chequingBalance: 500,
    creditBalance: 0,
    settings: { ...DEFAULT_GUARDRAIL_SETTINGS, requireZeroCredit: false },
  })
  expect(out.map((g) => [g.key, g.pass])).toEqual([
    ['runway', null],
    ['chequing', null],
  ])
})

test('chequing accounts are cash accounts named or typed chequing', () => {
  expect(isChequingAccount({ type: 'CASH', subtype: 'chequing', name: 'Everyday' })).toBe(true)
  expect(isChequingAccount({ type: 'CASH', subtype: null, name: 'Main Chequing' })).toBe(true)
  expect(isChequingAccount({ type: 'CASH', subtype: 'savings', name: 'Rainy day' })).toBe(false)
  expect(isChequingAccount({ type: 'CREDIT_CARD', subtype: null, name: 'Chequing card' })).toBe(
    false
  )
})

test('a debt account with no balance gives no answer, not paid off', () => {
  expect(debtOwed([])).toBe(0)
  expect(debtOwed([120.5, 0])).toBe(120.5)
  expect(debtOwed([0, null])).toBeNull()
  const credit = guardrails({
    runwayMonths: 6,
    chequingBalance: 1000,
    avgFixed: 500,
    creditBalance: debtOwed([null]),
    settings: DEFAULT_GUARDRAIL_SETTINGS,
  }).find((g) => g.key === 'credit')!
  expect(credit.pass).toBeNull()
  expect(credit.value).toBeNull()
})
