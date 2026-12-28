import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Prisma } from '@prisma/client'
import { resolveAmountCondition, ruleStateFingerprint } from '../../lib/finance/rule-conditions'
import { gateLargeWrite, DRY_RUN_THRESHOLD } from '../../lib/finance/dry-run'

process.env.FINANCE_DRY_RUN_SECRET = 'test-secret-for-rule-specs-0123456789'
/** `n` made-up row ids. */
const rows = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`)
const NOW = new Date('2026-11-19T12:00:00Z')

const stored = { amountOp: 'LT' as const, amountValue: new Prisma.Decimal('-50') }
const none = { amountOp: null, amountValue: null }

test('an amount-only edit keeps the saved operator and applies the new amount', () => {
  expect(resolveAmountCondition(stored, { amountValue: '-75.25' })).toEqual({
    ok: true,
    change: { amountOp: 'LT', amountValue: '-75.25' },
  })
  expect(resolveAmountCondition(stored, { amountValue: 120 })).toEqual({
    ok: true,
    change: { amountOp: 'LT', amountValue: '120' },
  })
})

test('an operator-only edit keeps the saved amount', () => {
  expect(resolveAmountCondition(stored, { amountOp: 'GT' })).toEqual({
    ok: true,
    change: { amountOp: 'GT', amountValue: '-50' },
  })
})

test('a half with nothing saved to pair with is an error, never a silent no-op', () => {
  const value = resolveAmountCondition(none, { amountValue: '10' })
  expect(value.ok).toBe(false)
  const op = resolveAmountCondition(none, { amountOp: 'EQ' })
  expect(op.ok).toBe(false)
  // Create has nothing saved either.
  expect(resolveAmountCondition(null, { amountValue: '10' }).ok).toBe(false)
})

test('amountOp null clears the condition; amountValue null alone is refused', () => {
  expect(resolveAmountCondition(stored, { amountOp: null })).toEqual({
    ok: true,
    change: { amountOp: null, amountValue: null },
  })
  expect(resolveAmountCondition(stored, { amountOp: null, amountValue: null })).toEqual({
    ok: true,
    change: { amountOp: null, amountValue: null },
  })
  expect(resolveAmountCondition(stored, { amountOp: null, amountValue: '5' }).ok).toBe(false)
  expect(resolveAmountCondition(stored, { amountValue: null }).ok).toBe(false)
})

test('nothing sent changes nothing; a bad amount is refused', () => {
  expect(resolveAmountCondition(stored, {})).toEqual({ ok: true, change: null })
  expect(resolveAmountCondition(stored, { amountOp: 'EQ', amountValue: 'abc' }).ok).toBe(false)
  expect(resolveAmountCondition(stored, { amountValue: '1.234' }).ok).toBe(false)
  expect(resolveAmountCondition(none, { amountOp: 'EQ', amountValue: '$1,200.50' })).toEqual({
    ok: true,
    change: { amountOp: 'EQ', amountValue: '1200.50' },
  })
})

const rule = {
  pattern: 'coffee',
  field: 'MERCHANT',
  matchType: 'CONTAINS',
  amountOp: null,
  amountValue: null,
  accountId: null,
  categoryId: 'c1',
  priority: 0,
  isActive: true,
  updatedAt: new Date('2026-11-01T00:00:00Z'),
}

test('the stored-rule fingerprint changes with any edit to the rule', () => {
  const base = ruleStateFingerprint(rule)
  expect(ruleStateFingerprint({ ...rule })).toBe(base)
  for (const edit of [
    { pattern: 'tea' },
    { categoryId: 'c2' },
    { field: 'STATEMENT' },
    { matchType: 'EXACT' },
    { amountOp: 'LT', amountValue: new Prisma.Decimal('-5') },
    { accountId: 'a1' },
    { priority: 3 },
    { isActive: false },
    { updatedAt: new Date('2026-11-02T00:00:00Z') },
  ]) {
    expect(ruleStateFingerprint({ ...rule, ...edit })).not.toBe(base)
  }
})

test('an update_rule dry run is refused once the stored rule changes', () => {
  const body = { applyToPast: true }
  const big = DRY_RUN_THRESHOLD + 5
  const params = (r: typeof rule) => ({ id: 'r1', ...body, ruleState: ruleStateFingerprint(r) })
  const dry = gateLargeWrite({
    tool: 'update_rule',
    params: params(rule),
    ids: rows(big),
    dryRun: true,
    now: NOW,
  })
  const dryRunId = dry.kind === 'dry-run' ? dry.dryRunId : ''
  expect(dryRunId).not.toBe('')
  expect(
    gateLargeWrite({
      tool: 'update_rule',
      params: params(rule),
      ids: rows(big),
      dryRunId,
      now: NOW,
    }).kind
  ).toBe('proceed')
  // Edited in the web app after the preview, even to a smaller match set.
  const edited = { ...rule, categoryId: 'c9', updatedAt: new Date('2026-11-19T11:00:00Z') }
  expect(
    gateLargeWrite({
      tool: 'update_rule',
      params: params(edited),
      ids: rows(1),
      dryRunId,
      now: NOW,
    }).kind
  ).toBe('refuse')
})

test('PATCH /rules/{id} binds the stored rule state into the dry run', () => {
  const src = readFileSync(join(process.cwd(), 'app/api/finance/rules/[id]/route.ts'), 'utf8')
  expect(src).toContain('ruleState: preview.storedState')
})
