import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import {
  handSetCategory,
  handToggleTransfer,
  RULE_REPLACEABLE,
  ruleMayReplace,
  rowsToRecategorise,
  ruleUpdateWhere,
  type PastRow,
} from '../../../lib/finance/apply-rule'
import { PAIRED_FLAG } from '../../../lib/import/pipeline'
import { dropAfterCutover } from '../../../lib/import/upload'
import { coveredByImport } from '../../../lib/plaid/cutover'
import type { MatchableRule } from '../../../lib/import/rules'
import type { ParsedRow } from '../../../lib/import/parsers/types'

// Synthetic data only: made-up merchants, amounts and ids.
const d = (v: string) => new Prisma.Decimal(v)

const rule: MatchableRule = {
  pattern: 'sample cafe',
  field: 'MERCHANT',
  matchType: 'CONTAINS',
  amountOp: null,
  amountValue: null,
  accountId: null,
  categoryId: 'cat-coffee',
  priority: 0,
}

const row = (over: Partial<PastRow>): PastRow => ({
  id: 'row',
  accountId: 'acc-1',
  amount: d('-4'),
  description: 'Sample Cafe #12',
  originalDescription: 'SAMPLE CAFE 12',
  categoryId: null,
  categorySource: null,
  ...over,
})

test('a hand-set category survives applying a matching rule to past rows', () => {
  // The rule imported it first, then the user re-filed it by hand.
  const imported = row({ id: 'hand', categoryId: 'cat-coffee', categorySource: 'RULE' })
  const edited: PastRow = { ...imported, ...handSetCategory('cat-groceries') }
  expect(edited.categorySource).toBe('USER')
  expect(rowsToRecategorise(rule, [edited, row({ id: 'free' })])).toEqual(['free'])
})

test('a category set before the marker existed is not replaced by a rule', () => {
  // Hand-picked or synced before categorySource existed: category, no marker.
  const legacy = row({ id: 'legacy', categoryId: 'cat-groceries', categorySource: null })
  const empty = row({ id: 'empty', categoryId: null, categorySource: null })
  const ruled = row({ id: 'ruled', categoryId: 'cat-groceries', categorySource: 'RULE' })
  expect(rowsToRecategorise(rule, [legacy, empty, ruled])).toEqual(['empty', 'ruled'])
  expect(ruleMayReplace({ categoryId: 'cat-1', categorySource: null })).toBe(false)
  expect(ruleMayReplace({ categoryId: null, categorySource: null })).toBe(true)
  expect(ruleMayReplace({ categoryId: 'cat-1', categorySource: 'IMPORT' })).toBe(true)
  expect(ruleMayReplace({ categoryId: 'cat-1', categorySource: 'USER' })).toBe(false)
})

test('the rule write checks the protection again, not only the ids', () => {
  const where = ruleUpdateWhere('u1', ['a', 'b'])
  expect(where).toMatchObject({ userId: 'u1', id: { in: ['a', 'b'] } })
  expect(where.OR).toEqual(RULE_REPLACEABLE.OR)
  // The filter never lets a USER or unmarked categorised row through.
  const allowed = (RULE_REPLACEABLE.OR ?? []) as { categorySource: unknown; categoryId?: unknown }[]
  expect(allowed).toContainEqual({ categorySource: null, categoryId: null })
  expect(allowed).toContainEqual({ categorySource: { in: ['RULE', 'IMPORT', 'AI'] } })
  expect(JSON.stringify(allowed)).not.toContain('USER')
})

test('a hand transfer toggle is marked USER, so a rule run keeps it', () => {
  const on = handToggleTransfer(true, 'cat-transfer')
  expect(on).toEqual({ isTransfer: true, categoryId: 'cat-transfer', categorySource: 'USER' })
  // An imported row the user toggled to Transfer: the rule leaves it.
  const imported = row({ id: 'toggled', categoryId: 'cat-misc', categorySource: 'IMPORT' })
  const toggled: PastRow = { ...imported, ...on }
  expect(rowsToRecategorise(rule, [toggled])).toEqual([])
  expect(handToggleTransfer(false, null)).toEqual({
    isTransfer: false,
    categoryId: null,
    categorySource: null,
  })
})

test('clearing a category clears the hand-set marker', () => {
  expect(handSetCategory(null)).toEqual({ categoryId: null, categorySource: null })
  expect(handSetCategory('cat-1')).toEqual({ categoryId: 'cat-1', categorySource: 'USER' })
})

test('paired transfer rows are not re-filed by a spending rule', () => {
  const transferRule: MatchableRule = { ...rule, pattern: 'e transfer', categoryId: 'cat-rent' }
  const paired = row({
    id: 'paired',
    description: 'E-Transfer Out',
    categoryId: 'cat-transfer',
    categorySource: 'RULE',
    reviewFlags: [PAIRED_FLAG],
  })
  const loose = row({ id: 'loose', description: 'E-Transfer Out', reviewFlags: [] })
  expect(rowsToRecategorise(transferRule, [paired, loose], 'FIXED')).toEqual(['loose'])
  expect(rowsToRecategorise(transferRule, [paired, loose])).toEqual(['loose'])
  // A rule into a transfer-like category may still re-file a paired row.
  expect(rowsToRecategorise(transferRule, [paired, loose], 'INVESTMENT')).toEqual([
    'paired',
    'loose',
  ])
})

test('Plaid rows on or before the cutover belong to the import', () => {
  const cutover = new Date('2026-01-31T00:00:00Z')
  expect(coveredByImport('2026-01-30', cutover)).toBe(true)
  expect(coveredByImport('2026-01-31', cutover)).toBe(true)
  expect(coveredByImport('2026-02-01', cutover)).toBe(false)
  expect(coveredByImport('2020-01-01', null)).toBe(false)
})

test('uploads drop rows after a Plaid-linked account cutover', () => {
  const r = (date: string, sourceKey: string): ParsedRow => ({
    date,
    amount: d('-1'),
    description: 'Sample',
    originalDescription: 'SAMPLE',
    sourceKey,
    pending: false,
  })
  const accountFor = (_s: string, key: string) => (key === 'unknown' ? undefined : `acc-${key}`)
  const { sources, afterCutover } = dropAfterCutover(
    [
      {
        source: 'cibc_visa',
        filename: 'v.csv',
        rows: [r('2026-01-31', 'live'), r('2026-02-01', 'live'), r('2026-02-01', 'manual')],
      },
      {
        source: 'wealthsimple',
        filename: 'w.csv',
        role: 'context',
        rows: [r('2026-03-01', 'live')],
      },
      { source: 'monarch', filename: 'm.csv', rows: [r('2026-03-01', 'unknown')] },
    ],
    accountFor,
    (id) => (id === 'acc-live' ? '2026-01-31' : undefined)
  )
  expect(afterCutover).toBe(1)
  expect(sources.map((s) => s.rows.length)).toEqual([2, 1, 1])
})
