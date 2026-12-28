import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import {
  convertMonarchRules,
  firstMatchingRule,
  matchRule,
  type MatchableRule,
  type MonarchRule,
} from '../../../lib/import/rules'

// Synthetic merchants and amounts only.
const d = (v: string) => new Prisma.Decimal(v)
const rule = (over: Partial<MatchableRule>): MatchableRule => ({
  pattern: 'sample cafe',
  field: 'MERCHANT',
  matchType: 'CONTAINS',
  amountOp: null,
  amountValue: null,
  accountId: null,
  categoryId: 'cat-1',
  priority: 0,
  ...over,
})
const row = {
  accountId: 'acc-1',
  amount: d('-20'),
  description: 'SAMPLE  Café, Toronto',
  originalDescription: 'POS 1234 SAMPLE CAFE',
}

test('contains match ignores case, punctuation and spacing', () => {
  expect(matchRule(rule({ pattern: 'Sample Café' }), row)).toBe(true)
  expect(matchRule(rule({ pattern: 'other shop' }), row)).toBe(false)
})

test('statement field reads the original description', () => {
  expect(matchRule(rule({ field: 'STATEMENT', pattern: 'pos 1234' }), row)).toBe(true)
  expect(matchRule(rule({ field: 'MERCHANT', pattern: 'pos 1234' }), row)).toBe(false)
})

test('amount and account conditions', () => {
  expect(matchRule(rule({ amountOp: 'EQ', amountValue: d('-20') }), row)).toBe(true)
  expect(matchRule(rule({ amountOp: 'LT', amountValue: d('-10') }), row)).toBe(true)
  expect(matchRule(rule({ amountOp: 'GT', amountValue: d('-10') }), row)).toBe(false)
  expect(matchRule(rule({ accountId: 'acc-2' }), row)).toBe(false)
})

test('highest priority wins', () => {
  const low = rule({ categoryId: 'low', priority: 1 })
  const high = rule({ categoryId: 'high', priority: 9 })
  expect(firstMatchingRule([low, high], row)?.categoryId).toBe('high')
})

const monarch = (id: string, criteria: MonarchRule['criteria'], category: string): MonarchRule => ({
  id,
  criteria,
  actions: { set_category_name: category },
})

test('Monarch rules: fee rule dropped, variants merged, expense amounts signed', () => {
  const input = [
    monarch('1', { merchant_names_legacy: ['monarch'] }, 'Fees'),
    monarch('2', { merchant_names: ['sample bike share city'] }, 'Transit'),
    monarch('3', { merchant_names: ['sample bicycle share city'] }, 'Transit'),
    monarch(
      '4',
      {
        merchant_names: ['sample landlord'],
        account_names: ['Sample  Account '],
        amount: { operator: 'gt', is_expense: true, value: 50 },
      },
      'Rent  '
    ),
    monarch('5', { merchant_names: ['sample unknown'] }, 'No Such Category'),
  ]
  const categories: Record<string, string> = {
    fees: 'c-fees',
    transit: 'c-transit',
    rent: 'c-rent',
  }
  const out = convertMonarchRules(
    input,
    (n) => categories[n.trim().toLowerCase()],
    (n) => (n.trim().replace(/\s+/g, ' ') === 'Sample Account' ? 'acc-1' : undefined)
  )
  expect(out.dropped.map((x) => x.id)).toEqual(['1', '5'])
  expect(out.merged).toEqual([
    { patterns: ['sample bike share city', 'sample bicycle share city'], into: 'share city' },
  ])
  const transit = out.rules.find((r) => r.categoryId === 'c-transit')!
  expect(transit.pattern).toBe('share city')
  expect(transit.monarchIds).toEqual(['2', '3'])
  const rent = out.rules.find((r) => r.categoryId === 'c-rent')!
  expect(rent.amountOp).toBe('LT')
  expect(rent.amountValue!.toString()).toBe('-50')
  expect(rent.accountId).toBe('acc-1')
  expect(rent.priority).toBeGreaterThan(transit.priority)
})

test('Monarch rules: every merchant and account a rule lists becomes a rule', () => {
  const accounts: Record<string, string> = { 'sample one': 'acc-1', 'sample two': 'acc-2' }
  const out = convertMonarchRules(
    [
      monarch(
        '1',
        {
          merchant_names: ['Sample Grocer', 'Other Market'],
          account_names: ['Sample One', 'Sample Two'],
        },
        'Food'
      ),
      monarch('2', { original_statement_values: ['POS SAMPLE', 'POS OTHER'] }, 'Food'),
      monarch('3', { merchant_names: ['Sample Grocer'], account_names: ['Gone Account'] }, 'Food'),
      monarch(
        '4',
        { merchant_names: ['Sample Grocer'], original_statement_values: ['POS SAMPLE'] },
        'Food'
      ),
    ],
    (n) => (n === 'Food' ? 'c-food' : undefined),
    (n) => accounts[n.trim().toLowerCase()]
  )
  const fromOne = out.rules.filter((r) => r.monarchIds.includes('1'))
  expect(fromOne.map((r) => `${r.pattern}|${r.accountId}`).sort()).toEqual([
    'other market|acc-1',
    'other market|acc-2',
    'sample grocer|acc-1',
    'sample grocer|acc-2',
  ])
  const fromTwo = out.rules.filter((r) => r.monarchIds.includes('2'))
  expect(fromTwo.map((r) => [r.field, r.pattern])).toEqual([
    ['STATEMENT', 'pos sample'],
    ['STATEMENT', 'pos other'],
  ])
  expect(out.dropped).toEqual([
    { id: '3', reason: 'account "Gone Account" not mapped' },
    { id: '4', reason: 'merchant and statement text together not supported' },
  ])
})

test('regex rules are retired and never match, whatever the pattern', () => {
  const rule = {
    pattern: '(a+)+$',
    field: 'MERCHANT' as const,
    matchType: 'REGEX' as const,
    amountOp: null,
    amountValue: null,
    accountId: null,
    categoryId: 'c',
    priority: 0,
  }
  const row = {
    accountId: 'x',
    amount: new Prisma.Decimal(-1),
    description: 'aaaa',
    originalDescription: 'aaaa',
  }
  expect(matchRule(rule, row)).toBe(false)
  expect(matchRule({ ...rule, pattern: 'aaaa' }, row)).toBe(false)
})
