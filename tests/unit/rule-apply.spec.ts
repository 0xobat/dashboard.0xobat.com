import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import {
  createCategorizationRule,
  matchableRule,
  planPublish,
  planRuleOnPast,
  publishImportBatch,
  updateCategorizationRule,
} from '../../lib/finance/mutations'
import { gateLargeWrite } from '../../lib/finance/dry-run'
import { PublishBody } from '../../lib/finance/api-schemas'
import { fakeTables, type Row } from './helpers/fake-tables'

// Made-up rows in memory: nothing connects.
process.env.FINANCE_DRY_RUN_SECRET = 'test-secret-for-rule-apply-0123456789'

const txn = (id: string, over: Row = {}): Row => ({
  id,
  userId: 'u1',
  accountId: 'acc-1',
  amount: new Prisma.Decimal('-12.5'),
  description: 'Sample cafe',
  originalDescription: 'SAMPLE CAFE 001',
  categoryId: null,
  categorySource: null,
  isTransfer: false,
  reviewFlags: [],
  date: new Date('2026-11-03T00:00:00Z'),
  ...over,
})

const setup = (transaction: Row[], over: Record<string, Row[]> = {}) =>
  fakeTables({
    category: [
      { id: 'cat-food', userId: 'u1', name: 'Groceries', type: 'PERSONAL', isActive: true },
      { id: 'cat-out', userId: 'u1', name: 'Dining', type: 'PERSONAL', isActive: true },
    ],
    account: [{ id: 'acc-1', userId: 'u1', currency: 'CAD' }],
    transaction,
    categorizationRule: over.rules ?? [],
    importBatch: over.importBatch ?? [],
  })

const plan = (ids: string[]) => ({ ids, categoryType: 'PERSONAL' as const })

test('the audit row of a past run holds what each written row had before', async () => {
  const db = setup([
    txn('filed', { categoryId: 'cat-out', categorySource: 'AI' }),
    txn('empty'),
    // Set by hand after the plan was made: kept, and not listed.
    txn('hand', { categoryId: 'cat-out', categorySource: 'USER' }),
  ])
  const made = await createCategorizationRule('u1', 'sample cafe', 'cat-food', 'claude', {
    applyTo: plan(['filed', 'empty', 'hand']),
  })
  expect(made).toMatchObject({ success: true, applied: { updated: 2 } })
  expect(db.transaction.map((t) => t.categoryId)).toEqual(['cat-food', 'cat-food', 'cat-out'])
  expect(db.auditLog[1]).toMatchObject({
    before: {
      rows: [
        { id: 'filed', categoryId: 'cat-out', categorySource: 'AI', isTransfer: false },
        { id: 'empty', categoryId: null, categorySource: null, isTransfer: false },
      ],
    },
    after: { updated: 2, ids: ['filed', 'empty'] },
  })
})

test('when the past run fails the rule is not saved either, and the same call then works', async () => {
  const db = setup([txn('t1')])
  const table = db.db.transaction as { updateManyAndReturn: unknown }
  const works = table.updateManyAndReturn
  const create = () =>
    createCategorizationRule('u1', 'sample cafe', 'cat-food', 'claude', { applyTo: plan(['t1']) })

  table.updateManyAndReturn = async () => {
    throw new Error('connection lost')
  }
  await expect(create()).rejects.toThrow('connection lost')
  expect(db.categorizationRule).toHaveLength(0)
  expect(db.auditLog).toHaveLength(0)

  table.updateManyAndReturn = works
  expect((await create()).success).toBe(true)

  // An edit is all or nothing too.
  const rule = Object.assign(db.categorizationRule[0]!, { updatedAt: new Date() })
  table.updateManyAndReturn = async () => {
    throw new Error('connection lost')
  }
  await expect(
    updateCategorizationRule(
      'u1',
      rule.id as string,
      { categoryId: 'cat-out' },
      'claude',
      plan(['t1'])
    )
  ).rejects.toThrow('connection lost')
  expect(db.categorizationRule[0]!.categoryId).toBe('cat-food')
})

test('create_rule refuses a dry run whose rows were swapped for others since', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => txn(`t${i}`))
  const db = setup(rows)
  const params = { pattern: 'sample cafe', categoryId: 'cat-food', applyToPast: true }
  const gate = async (over: { dryRun?: boolean; dryRunId?: string }) => {
    const planned = await planRuleOnPast('u1', matchableRule(params))
    if ('ok' in planned) throw new Error(planned.error)
    return gateLargeWrite({ tool: 'create_rule', params, ids: planned.ids, ...over })
  }
  const dryRun = async () => {
    const out = await gate({ dryRun: true })
    return out.kind === 'dry-run' ? out.dryRunId : ''
  }
  const stale = await dryRun()

  // One sampled row is filed by hand and a new bank row arrives: still 30.
  Object.assign(rows[0]!, { categoryId: 'cat-out', categorySource: 'USER' })
  db.transaction.push(txn('new'))
  expect((await gate({ dryRunId: stale })).kind).toBe('refuse')
  expect((await gate({ dryRunId: await dryRun() })).kind).toBe('proceed')
})

test('publishing a batch of more than 25 rows needs a dry run', async () => {
  const batch = (n: number) =>
    setup(
      Array.from({ length: n }, (_, i) =>
        txn(`t${i}`, { importBatchId: 'b1', categoryId: 'cat-food' })
      ),
      { importBatch: [{ id: 'b1', userId: 'u1', status: 'STAGED', rowCount: n }] }
    )
  const gate = async (over: { dryRun?: boolean; dryRunId?: string } = {}) => {
    const planned = await planPublish('u1', 'b1', { requireChecks: false })
    if (!planned.ok) throw new Error(planned.code)
    return gateLargeWrite({
      tool: 'publish_import_batch',
      params: { id: 'b1' },
      ids: planned.ids,
      ...over,
    })
  }
  const db = batch(30)
  expect((await gate()).kind).toBe('refuse')
  const dry = await gate({ dryRun: true })
  expect((await gate({ dryRunId: dry.kind === 'dry-run' ? dry.dryRunId : '' })).kind).toBe(
    'proceed'
  )
  expect(await publishImportBatch('u1', 'b1', 'claude', { requireChecks: false })).toMatchObject({
    ok: true,
    result: { status: 'PUBLISHED' },
  })
  expect(db.importBatch[0]!.status).toBe('PUBLISHED')
  await expect(gate()).rejects.toThrow('NOT_STAGED')
  batch(25)
  expect((await gate()).kind).toBe('proceed')

  // The route runs that gate and takes only its fields.
  expect(PublishBody.safeParse({ dryRunId: 'x' }).success).toBe(true)
  expect(PublishBody.safeParse({ force: true }).success).toBe(false)
  const route = readFileSync('app/api/finance/import-batches/[id]/publish/route.ts', 'utf8')
  expect(route.indexOf('gateWrite(')).toBeGreaterThan(0)
  expect(route.indexOf('gateWrite(')).toBeLessThan(route.indexOf('await publishImportBatch('))
})
