import { test, expect } from '@playwright/test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Prisma } from '@prisma/client'
import {
  BudgetPutBody,
  BulkCategoryBody,
  GoalPatchBody,
  RuleCreateBody,
  RulePatchBody,
  TransactionPatchBody,
  dryRunParams,
} from '../../lib/finance/api-schemas'
import { DRY_RUN_THRESHOLD, gateLargeWrite } from '../../lib/finance/dry-run'
import { auditJson } from '../../lib/finance/audit'
import { toTransactionFilters } from '../../lib/finance/api-shape'
import { MAX_WRITE_BODY_BYTES, readWriteBody } from '../../lib/finance/api-body'

process.env.FINANCE_DRY_RUN_SECRET = 'test-secret-for-write-specs-0123456789'
/** `n` made-up row ids. */
const rows = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`)
const NOW = new Date('2026-11-19T12:00:00Z')

test('bulk recategorise takes exactly one of ids or a non-empty filter', () => {
  expect(BulkCategoryBody.safeParse({ categoryId: 'c1', ids: ['t1'] }).success).toBe(true)
  expect(
    BulkCategoryBody.safeParse({ categoryId: 'c1', filter: { merchant: 'coffee' } }).success
  ).toBe(true)
  expect(BulkCategoryBody.safeParse({ categoryId: 'c1' }).success).toBe(false)
  expect(
    BulkCategoryBody.safeParse({ categoryId: 'c1', ids: ['t1'], filter: { q: 'x' } }).success
  ).toBe(false)
  // An empty filter would select the whole ledger.
  expect(BulkCategoryBody.safeParse({ categoryId: 'c1', filter: {} }).success).toBe(false)
  expect(
    BulkCategoryBody.safeParse({ categoryId: 'c1', filter: { needsReview: false } }).success
  ).toBe(false)
  expect(BulkCategoryBody.safeParse({ categoryId: 'c1', ids: [] }).success).toBe(false)
  expect(BulkCategoryBody.safeParse({ categoryId: 'c1', ids: ['t1'], extra: true }).success).toBe(
    false
  )
})

test('the dry run binds the params without dryRun and dryRunId', () => {
  const body = { categoryId: 'c1', filter: { merchant: 'coffee' }, dryRun: true }
  const params = dryRunParams(body)
  expect(params).toEqual({ categoryId: 'c1', filter: { merchant: 'coffee' } })

  const big = DRY_RUN_THRESHOLD + 5
  const dry = gateLargeWrite({
    tool: 'bulk_recategorize',
    params,
    ids: rows(big),
    dryRun: true,
    now: NOW,
  })
  expect(dry.kind).toBe('dry-run')
  const dryRunId = dry.kind === 'dry-run' ? dry.dryRunId : ''

  const real = dryRunParams({ ...body, dryRun: undefined, dryRunId })
  expect(
    gateLargeWrite({ tool: 'bulk_recategorize', params: real, ids: rows(big), dryRunId, now: NOW })
      .kind
  ).toBe('proceed')

  // Over the threshold with no id, or with changed params: refused, nothing written.
  expect(
    gateLargeWrite({ tool: 'bulk_recategorize', params: real, ids: rows(big), now: NOW }).kind
  ).toBe('refuse')
  const changed = { ...real, categoryId: 'c2' }
  expect(
    gateLargeWrite({
      tool: 'bulk_recategorize',
      params: changed,
      ids: rows(big),
      dryRunId,
      now: NOW,
    }).kind
  ).toBe('refuse')
  // Expired.
  const later = new Date(NOW.getTime() + 16 * 60 * 1000)
  expect(
    gateLargeWrite({
      tool: 'bulk_recategorize',
      params: real,
      ids: rows(big),
      dryRunId,
      now: later,
    }).kind
  ).toBe('refuse')
  // A dry run for a rule cannot authorise a bulk recategorise.
  expect(
    gateLargeWrite({ tool: 'create_rule', params: real, ids: rows(big), dryRunId, now: NOW }).kind
  ).toBe('refuse')
})

test('write bodies are strict and say what is wrong', () => {
  expect(TransactionPatchBody.safeParse({}).success).toBe(false)
  expect(TransactionPatchBody.safeParse({ categoryId: null }).success).toBe(true)
  expect(TransactionPatchBody.safeParse({ amount: -5 }).success).toBe(false)
  expect(BudgetPutBody.safeParse({ month: '2026-10', amount: 100 }).success).toBe(false)
  expect(
    BudgetPutBody.safeParse({ month: '2026-10', categoryId: 'c', groupId: 'g', amount: 1 }).success
  ).toBe(false)
  expect(BudgetPutBody.safeParse({ month: '2026-10', categoryId: 'c', amount: -1 }).success).toBe(
    false
  )
  expect(BudgetPutBody.safeParse({ month: '2026-10', groupId: 'g', amount: null }).success).toBe(
    true
  )
  expect(
    RuleCreateBody.safeParse({ pattern: 'x', categoryId: 'c', matchType: 'REGEX' }).success
  ).toBe(false)
  expect(GoalPatchBody.safeParse({}).success).toBe(false)
})

test('audit before and after are plain JSON: decimals as numbers, dates as ISO', () => {
  expect(
    auditJson({
      amount: new Prisma.Decimal('-12.50'),
      at: new Date('2026-10-01T00:00:00Z'),
      nested: [{ v: new Prisma.Decimal('3') }],
    })
  ).toEqual({ amount: -12.5, at: '2026-10-01T00:00:00.000Z', nested: [{ v: 3 }] })
})

/** The body of an exported function in a source file. */
function fnBody(src: string, name: string): string {
  return src.match(new RegExp(`export async function ${name}\\([\\s\\S]*?\\n}\\n`))?.[0] ?? ''
}

test('archive never deletes: categories and goals are hidden, not removed', () => {
  const src = readFileSync('lib/finance/mutations.ts', 'utf8')
  for (const name of ['archiveCategory', 'updateCategory', 'archiveGoal']) {
    const body = fnBody(src, name)
    expect(body, name).not.toBe('')
    expect(body, name).not.toMatch(/\.delete(Many)?\(/)
  }
  expect(fnBody(src, 'archiveGoal')).toContain('isActive: false')
  expect(fnBody(src, 'archiveCategory')).toContain('isActive: false')
  // Deleting a rule removes the rule only, never transactions.
  expect(fnBody(src, 'deleteCategorizationRule')).not.toMatch(/transaction\.delete/)
})

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? routeFiles(path) : name === 'route.ts' ? [path] : []
  })
}

test('every finance API write is RW-guarded and records its actor', () => {
  const writes = routeFiles('app/api/finance').filter((f) =>
    /export async function (POST|PATCH|PUT|DELETE)\b/.test(readFileSync(f, 'utf8'))
  )
  expect(writes.length).toBeGreaterThanOrEqual(15)
  for (const f of writes) {
    const src = readFileSync(f, 'utf8')
    const guarded =
      src.includes('financeWrite(') || src.includes("guardFinanceRequest(request, 'rw')")
    expect(guarded, f).toBe(true)
    if (!src.includes('financeWrite(')) expect(src, f).toContain('financeActorOf(request)')
  }
})

test('no finance route links, unlinks or moves money', () => {
  for (const f of routeFiles('app/api/finance')) {
    const src = readFileSync(f, 'utf8')
    expect(src, f).not.toMatch(
      /getPlaidClient|itemRemove|disconnectPlaidItem|linkToken|transfer\w*Create/
    )
  }
})

test('a bulk filter maps to the same ledger filters as list_transactions', () => {
  // needsReview is the review queue's rule; without the mapping the ledger
  // query would ignore it and select every transaction.
  expect(toTransactionFilters({ needsReview: true })).toMatchObject({
    uncategorizedOnly: true,
    hiddenFilter: 'exclude',
  })
  const plain = toTransactionFilters({ needsReview: false, merchant: 'coffee', minAmount: -50 })
  expect(plain).toMatchObject({ merchant: 'coffee', minAmount: -50 })
  expect(plain.uncategorizedOnly).toBeUndefined()
  expect(Object.keys(toTransactionFilters({ month: '2026-10' }))).not.toContain('needsReview')
})

test('a rule switched off in the same call is never applied to past rows', () => {
  expect(RulePatchBody.safeParse({ isActive: false, applyToPast: true }).success).toBe(false)
  expect(RulePatchBody.safeParse({ isActive: true, applyToPast: true }).success).toBe(true)
  expect(RulePatchBody.safeParse({ isActive: false }).success).toBe(true)
  // A rule that is already off is refused by the route, which reads the stored flag.
  const route = readFileSync(join('app/api/finance/rules/[id]/route.ts'), 'utf8')
  expect(route).toContain('RULE_INACTIVE')
})

test('write bodies are capped: over the limit is a 413, empty reads as {}', async () => {
  const post = (body?: string) =>
    new Request('http://localhost/api/finance/budget', { method: 'POST', body })

  const big = await readWriteBody(post(JSON.stringify({ notes: 'x'.repeat(MAX_WRITE_BODY_BYTES) })))
  expect(big).toMatchObject({ ok: false, status: 413, code: 'BODY_TOO_LARGE' })

  expect(await readWriteBody(post())).toEqual({ ok: true, raw: {} })
  expect(await readWriteBody(post('{"a":1}'))).toEqual({ ok: true, raw: { a: 1 } })
  expect(await readWriteBody(post('{nope'))).toMatchObject({ ok: false, status: 400 })

  // A bulk recategorise at its id limit still fits under the cap.
  const ids = Array.from({ length: 1000 }, () => crypto.randomUUID())
  expect(BulkCategoryBody.safeParse({ categoryId: 'c1', ids }).success).toBe(true)
  const atLimit = await readWriteBody(post(JSON.stringify({ categoryId: 'c1', ids })))
  expect(atLimit.ok).toBe(true)
})
