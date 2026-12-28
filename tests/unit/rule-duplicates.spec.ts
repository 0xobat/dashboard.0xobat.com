import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import { prisma } from '../../lib/prisma'
import {
  createCategorizationRule,
  matchableRule,
  planRuleOnPast,
  previewRuleUpdate,
  updateCategorizationRule,
} from '../../lib/finance/mutations'
import { firstMatchingRule, type MatchableRule } from '../../lib/import/rules'
import type { PastRow } from '../../lib/finance/apply-rule'

// Made-up rules. The Prisma calls the mutations make are stubbed: nothing connects.
type Stored = MatchableRule & { id: string; isActive: boolean; updatedAt: Date }

const d = (v: string) => new Prisma.Decimal(v)
const stored = (over: Partial<Stored> & { id: string }): Stored => ({
  pattern: 'e-transfer sample person',
  field: 'MERCHANT',
  matchType: 'CONTAINS',
  amountOp: null,
  amountValue: null,
  accountId: null,
  categoryId: 'cat-rent',
  priority: 100,
  isActive: true,
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
})

const real: Record<string, unknown> = {}
let rules: Stored[] = []
let past: PastRow[] = []
const hiddenCategories = new Set<string>()

test.beforeEach(() => {
  rules = []
  past = []
  hiddenCategories.clear()
  type Where = { id?: string | { not: string }; pattern?: string }
  const matching = (where: Where) =>
    rules.filter(
      (r) =>
        (typeof where.id !== 'string' || r.id === where.id) &&
        (typeof where.id !== 'object' || r.id !== where.id.not) &&
        (where.pattern === undefined || r.pattern === where.pattern)
    )
  const stub: Record<string, unknown> = {
    category: {
      findFirst: async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        name: where.id,
        type: 'PERSONAL',
        isActive: true,
      }),
      count: async () => 1,
    },
    categorizationRule: {
      findFirst: async ({ where }: { where: Where }) => matching(where)[0] ?? null,
      findFirstOrThrow: async ({ where }: { where: Where }) => matching(where)[0]!,
      findMany: async ({ where }: { where: Where }) =>
        matching(where).map((r) => ({
          ...r,
          category: { isActive: !hiddenCategories.has(r.categoryId) },
        })),
      aggregate: async () => ({ _max: { priority: Math.max(0, ...rules.map((r) => r.priority)) } }),
      create: async ({ data }: { data: Partial<Stored> }) => {
        const rule = stored({ ...data, id: `r${rules.length + 1}` })
        rules.push(rule)
        return rule
      },
      updateMany: async ({ where, data }: { where: Where; data: Partial<Stored> }) => {
        for (const r of matching(where)) Object.assign(r, data)
      },
    },
    transaction: { findMany: async () => past },
    auditLog: { create: async () => ({ id: 'audit-1' }) },
  }
  stub.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(stub)
  const client = prisma as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(stub)) {
    real[key] = client[key]
    client[key] = value
  }
})

test.afterEach(() => {
  Object.assign(prisma, real)
})

const TEXT = 'e-transfer sample person'
const rent = { amountOp: 'EQ' as const, amountValue: d('-850') }
const create = (categoryId: string, opts?: Parameters<typeof createCategorizationRule>[4]) =>
  createCategorizationRule('u1', TEXT, categoryId, 'web', opts)

const filedUnder = (amount: string) =>
  firstMatchingRule(rules, {
    accountId: 'acc-1',
    amount: d(amount),
    description: 'E-Transfer Sample Person',
    originalDescription: '',
  })?.categoryId

test('one amount is Rent and any other is Reimbursements, whichever rule is made first', async () => {
  for (const order of [
    ['rent', 'other'],
    ['other', 'rent'],
  ]) {
    // With the settings form's priority (100 for both), and with the default one.
    for (const priority of [100, undefined]) {
      rules = []
      for (const which of order) {
        const made =
          which === 'rent'
            ? await create('cat-rent', { ...rent, priority })
            : await create('cat-reimb', { priority })
        expect(made.success).toBe(true)
      }
      expect(filedUnder('-850')).toBe('cat-rent')
      expect(filedUnder('-40')).toBe('cat-reimb')
    }
  }
})

test('the same text is allowed on another account, field, match type or amount', async () => {
  rules = [stored({ id: 'r0', ...rent })]
  for (const opts of [
    { ...rent, accountId: 'acc-1' },
    { ...rent, field: 'STATEMENT' as const },
    { ...rent, matchType: 'EXACT' as const },
    { ...rent, amountOp: 'LT' as const },
    { amountOp: 'EQ' as const, amountValue: d('-900') },
  ]) {
    expect((await create('cat-reimb', opts)).success).toBe(true)
  }
})

const at = (amount: string, over: Partial<PastRow> = {}): PastRow => ({
  id: `row${amount}`,
  accountId: 'acc-1',
  amount: d(amount),
  description: 'E-Transfer Sample Person',
  originalDescription: '',
  categoryId: null,
  categorySource: null,
  ...over,
})

test('a new rule beats an unrelated broader one, and still yields to its narrower twin', async () => {
  for (const isActive of [true, false]) {
    rules = [
      stored({ id: 'r-rent', ...rent, isActive }),
      stored({ id: 'r-any', pattern: 'e-transfer', categoryId: 'cat-transfer', priority: 110 }),
    ]
    const made = await create('cat-reimb')
    expect(made.success && made.rule.priority).toBe(120)
    expect(filedUnder('-40')).toBe('cat-reimb')
  }
  rules[0]!.isActive = true
  expect(filedUnder('-850')).toBe('cat-rent')
})

test('on the same text the narrower rule wins at any priority, in any order', () => {
  const plain = { categoryId: 'broad' }
  const pairs: [Partial<Stored>, Partial<Stored>][] = [
    [{ matchType: 'EXACT' }, plain],
    [rent, plain],
    [{ accountId: 'acc-1' }, plain],
    [{ ...rent, accountId: 'acc-1' }, rent],
    [rent, { amountOp: 'LT', amountValue: d('-500') }],
    [rent, { amountOp: 'GT', amountValue: d('-900') }],
    [
      { amountOp: 'LT', amountValue: d('-800') },
      { amountOp: 'LT', amountValue: d('-500') },
    ],
    [{ ...rent, matchType: 'EXACT' }, rent],
    [rent, { matchType: 'EXACT' }],
  ]
  for (const [narrow, broad] of pairs) {
    for (const priority of [100, 200]) {
      const a = stored({ id: 'narrow', ...narrow, categoryId: 'narrow' })
      const b = stored({ id: 'broad', ...broad, categoryId: 'broad', priority })
      expect(firstMatchingRule([a, b], at('-850'))?.id).toBe('narrow')
      expect(firstMatchingRule([b, a], at('-850'))?.id).toBe('narrow')
    }
  }
})

test('priority still decides between different texts and between unrelated conditions', () => {
  const long = stored({ id: 'long' })
  const short = stored({ id: 'short', pattern: 'e-transfer', priority: 200 })
  expect(firstMatchingRule([long, short], at('-850'))?.id).toBe('short')
  const amount = stored({ id: 'amount', ...rent })
  const account = stored({ id: 'account', accountId: 'acc-1', priority: 200 })
  expect(firstMatchingRule([amount, account], at('-850'))?.id).toBe('account')
})

test('applying the plain rule to past rows leaves the rows its narrower twin files', async () => {
  rules = [stored({ id: 'r-rent', ...rent })]
  past = [at('-850', { categoryId: 'cat-rent', categorySource: 'RULE' }), at('-40')]
  // Before the rule exists, as the API plans it, and after, as Settings does.
  const planned = matchableRule({ pattern: TEXT, categoryId: 'cat-reimb' })
  expect(await planRuleOnPast('u1', planned)).toMatchObject({ ids: ['row-40'] })
  expect((await create('cat-reimb')).success).toBe(true)
  expect(await planRuleOnPast('u1', rules[1]!)).toMatchObject({ ids: ['row-40'] })
  // The other way round, the rent rule takes back a row the plain one filed.
  past = [at('-850', { categoryId: 'cat-reimb', categorySource: 'RULE' })]
  expect(await planRuleOnPast('u1', rules[0]!)).toMatchObject({ ids: ['row-850'] })
})

test('a past run yields only to rules in use that go first', async () => {
  const any = { pattern: 'e-transfer', categoryId: 'cat-transfer' }
  past = [at('-40')]
  const run = async (over: Partial<Stored>) => {
    rules = [stored({ id: 'r-other', ...any, ...over })]
    const plan = await planRuleOnPast('u1', stored({ id: 'r-new', categoryId: 'cat-reimb' }))
    return 'ids' in plan ? plan.ids : plan
  }
  expect(await run({ priority: 200 })).toEqual([])
  expect(await run({ priority: 200, isActive: false })).toEqual(['row-40'])
  expect(await run({ priority: 100 })).toEqual(['row-40'])
  hiddenCategories.add('cat-transfer')
  expect(await run({ priority: 200 })).toEqual(['row-40'])
  hiddenCategories.clear()
  // An edited rule is planned as edited, not against its own saved version.
  rules = [stored({ id: 'r1', priority: 300 })]
  expect(
    await planRuleOnPast('u1', stored({ id: 'r1', categoryId: 'cat-reimb', priority: 50 }))
  ).toMatchObject({ ids: ['row-40'] })
})

test('the same text and conditions are refused, naming the rule already there', async () => {
  rules = [stored({ id: 'r-plain' }), stored({ id: 'r-rent', ...rent })]
  expect(await create('cat-reimb')).toMatchObject({
    success: false,
    code: 'DUPLICATE_PATTERN',
    existingRuleId: 'r-plain',
  })
  // Written another way, it is still the same amount.
  expect(await create('cat-reimb', { amountOp: 'EQ', amountValue: d('-850.00') })).toMatchObject({
    success: false,
    existingRuleId: 'r-rent',
  })
  // Rules match without regard to capitals, so changing them does not make a new rule.
  expect(
    await createCategorizationRule('u1', 'E-TRANSFER Sample Person', 'cat-reimb', 'web')
  ).toMatchObject({ success: false, existingRuleId: 'r-plain' })
  expect(rules).toHaveLength(2)
})

test('a new rule still goes above every other rule by default', async () => {
  rules = [stored({ id: 'r0', pattern: 'sample cafe', priority: 300 })]
  const made = await create('cat-reimb')
  expect(made.success && made.rule.priority).toBe(310)
})

test('an edit may not turn a rule into a copy of another', async () => {
  rules = [stored({ id: 'r-plain' }), stored({ id: 'r-rent', ...rent })]
  const patch = { amountOp: null }
  const refused = { ok: false, code: 'DUPLICATE_PATTERN', details: { existingRuleId: 'r-plain' } }
  expect(await updateCategorizationRule('u1', 'r-rent', patch, 'web')).toMatchObject(refused)
  // The dry run says so too, before anything is applied to past rows.
  expect(await previewRuleUpdate('u1', 'r-rent', patch)).toMatchObject(refused)
  expect(rules[1]!.amountOp).toBe('EQ')
})

test('an edit that leaves the text and conditions alone always saves', async () => {
  // Two copies saved before the check existed (capitals apart).
  rules = [stored({ id: 'a' }), stored({ id: 'b', pattern: 'E-Transfer SAMPLE Person' })]
  const out = await updateCategorizationRule(
    'u1',
    'b',
    { pattern: 'E-Transfer SAMPLE Person', amountOp: null, isActive: false },
    'web'
  )
  expect(out.ok).toBe(true)
  expect(rules[1]!.isActive).toBe(false)
})

test('the database no longer holds one rule per text', () => {
  const schema = readFileSync('prisma/schema.prisma', 'utf8')
  const model = schema.match(/^model CategorizationRule \{[\s\S]*?^\}/m)?.[0] ?? ''
  expect(model).not.toContain('@@unique([userId, pattern])')
  const sql = readFileSync('prisma/migrations/0_init/migration.sql', 'utf8')
  expect(sql).not.toContain('categorization_rules_user_id_pattern_key')
})
