import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fakeTables, type Row } from './helpers/fake-tables'
import {
  applyBulkRecategorize,
  applyCategoriserResults,
  planBulkRecategorize,
  recategorizeTransaction,
  setTransactionTransfer,
  updateTransaction,
} from '../../lib/finance/mutations'

// Made-up rows in memory: nothing connects.
const row = (over: Row & { id: string }): Row => ({
  userId: 'u1',
  categoryId: null,
  categorySource: null,
  isTransfer: false,
  isExcluded: false,
  description: 'Sample cafe',
  notes: null,
  ...over,
})

const ledger = (rows: Row[]) =>
  fakeTables({
    transaction: rows,
    category: [
      { id: 'cat-transfer', name: 'Transfer', type: 'TRANSFER' },
      { id: 'cat-food', name: 'Groceries', type: 'PERSONAL' },
      { id: 'cat-rent', name: 'Rent', type: 'FIXED' },
    ].map((c) => ({ ...c, userId: 'u1', isActive: true })),
  })

test('pressing Exclude twice from a stale screen leaves the row excluded, with an audit row', async () => {
  const rows = [row({ id: 't1' })]
  const { auditLog: audits } = ledger(rows)
  await updateTransaction('u1', 't1', { excluded: true }, 'web')
  await updateTransaction('u1', 't1', { excluded: true }, 'web')
  expect(rows[0]!.isExcluded).toBe(true)
  expect(audits[0]).toMatchObject({
    actor: 'web',
    entityId: 't1',
    before: { isExcluded: false },
    after: { isExcluded: true },
  })
  // And it comes back.
  await updateTransaction('u1', 't1', { excluded: false }, 'web')
  expect(rows[0]!.isExcluded).toBe(false)
})

test('marking a transfer sets a value, so a repeat changes nothing', async () => {
  const rows = [row({ id: 't1' }), row({ id: 'card', isTransfer: true, categoryId: 'cat-card' })]
  const { auditLog: audits } = ledger(rows)
  await setTransactionTransfer('u1', 't1', true, 'web')
  await setTransactionTransfer('u1', 't1', true, 'web')
  expect(rows[0]).toMatchObject({
    isTransfer: true,
    categoryId: 'cat-transfer',
    categorySource: 'USER',
  })
  expect(audits).toHaveLength(1)
  expect(audits[0]).toMatchObject({
    entityId: 't1',
    before: { isTransfer: false },
    after: { isTransfer: true },
  })
  // A card payment that already is one keeps its own category.
  await setTransactionTransfer('u1', 'card', true, 'web')
  expect(rows[1]!.categoryId).toBe('cat-card')
  expect(await setTransactionTransfer('u1', 'nope', true, 'web')).toMatchObject({
    ok: false,
    code: 'NOT_FOUND',
  })
})

test('the categoriser never overwrites a row filed, moved or excluded while it was thinking', async () => {
  const rows = [
    row({ id: 'open' }),
    row({ id: 'hand', categoryId: 'cat-rent', categorySource: 'USER' }),
    row({ id: 'moved', isTransfer: true }),
    row({ id: 'out', isExcluded: true }),
    row({ id: 'gone' }),
  ]
  const { auditLog: audits } = ledger(rows)
  const filed = (id: string, categoryId = 'cat-food') => ({
    id,
    categoryId,
    isTransfer: false,
    categorySource: 'AI' as const,
  })
  const written = await applyCategoriserResults(
    'u1',
    [filed('open'), filed('hand'), filed('moved'), filed('out'), filed('gone', 'cat-gone')],
    'web'
  )
  expect(written).toBe(1)
  expect(rows.map((r) => r.categoryId)).toEqual(['cat-food', 'cat-rent', null, null, null])
  expect(audits).toHaveLength(1)
  expect(audits[0]).toMatchObject({
    tool: 'categorize_uncategorized',
    after: { rows: [{ id: 'open', categoryId: 'cat-food' }] },
  })
})

test('an edit saves what was sent, leaves the rest, and records both sides', async () => {
  const rows = [row({ id: 't1', categoryId: 'cat-rent', categorySource: 'AI' })]
  const { auditLog: audits } = ledger(rows)
  const result = await updateTransaction(
    'u1',
    't1',
    { categoryId: 'cat-food', merchantName: '  Corner shop ', notes: ' split with Sam ' },
    'claude'
  )
  expect(result).toMatchObject({ ok: true, auditId: audits[0]!.id })
  expect(rows[0]).toMatchObject({
    categoryId: 'cat-food',
    categorySource: 'USER',
    description: 'Corner shop',
    descriptionEdited: true,
    notes: 'split with Sam',
    isExcluded: false,
  })
  expect(audits[0]).toMatchObject({
    userId: 'u1',
    actor: 'claude',
    tool: 'update_transaction',
    before: { categoryId: 'cat-rent', categorySource: 'AI', description: 'Sample cafe' },
    after: { categoryId: 'cat-food', categorySource: 'USER', description: 'Corner shop' },
  })
  expect(await updateTransaction('u1', 't1', {}, 'claude')).toMatchObject({ code: 'INVALID_INPUT' })
  expect(audits).toHaveLength(1)
})

test('no write reaches another user’s row, or takes another user’s category', async () => {
  const theirs = row({ id: 'theirs', userId: 'u2' })
  const rows = [row({ id: 'mine' }), theirs]
  const { auditLog: audits, category } = ledger(rows)
  category.push({ id: 'cat-u2', name: 'Pets', type: 'PERSONAL', userId: 'u2', isActive: true })
  const before = { ...theirs }

  expect(await updateTransaction('u1', 'theirs', { excluded: true }, 'web')).toMatchObject({
    code: 'NOT_FOUND',
  })
  await expect(recategorizeTransaction('u1', 'theirs', 'cat-food', 'web')).rejects.toThrow()
  expect(await setTransactionTransfer('u1', 'theirs', true, 'web')).toMatchObject({ ok: false })
  // A plan naming their row (built by hand here) still cannot write it.
  const plan = { categoryId: 'cat-food', isTransfer: false, ids: ['mine', 'theirs'] }
  expect((await applyBulkRecategorize('u1', plan, 'web')).result.updated).toBe(1)
  expect(
    await applyCategoriserResults('u1', [{ ...plan, id: 'theirs', categorySource: 'AI' }], 'web')
  ).toBe(0)
  expect(theirs).toEqual(before)

  for (const result of [
    await updateTransaction('u1', 'mine', { categoryId: 'cat-u2' }, 'web'),
    await planBulkRecategorize('u1', { ids: ['mine'] }, 'cat-u2'),
  ]) {
    expect(result).toMatchObject({ ok: false, code: 'CATEGORY_NOT_FOUND' })
  }
  expect(rows[0]!.categoryId).toBe('cat-food')
  expect(JSON.stringify(audits)).not.toContain('theirs')
})

test('a bulk recategorise plans only the rows that change, then files them by hand', async () => {
  const rows = [
    row({ id: 'open', date: new Date('2099-01-03') }),
    row({
      id: 'rule',
      date: new Date('2099-01-02'),
      categoryId: 'cat-food',
      categorySource: 'RULE',
    }),
    row({
      id: 'there',
      date: new Date('2099-01-01'),
      categoryId: 'cat-transfer',
      isTransfer: true,
    }),
    row({ id: 'other', date: new Date('2099-01-01') }),
  ]
  const { auditLog: audits } = ledger(rows)
  const planned = await planBulkRecategorize(
    'u1',
    { ids: ['open', 'rule', 'there', 'gone'] },
    'cat-transfer'
  )
  expect(planned).toEqual({
    ok: true,
    plan: { categoryId: 'cat-transfer', isTransfer: true, ids: ['open', 'rule'] },
  })
  // Planning writes nothing.
  expect(rows[0]!.categoryId).toBeNull()
  if (!planned.ok) return

  expect((await applyBulkRecategorize('u1', planned.plan, 'claude')).result.updated).toBe(2)
  for (const r of rows.slice(0, 2)) {
    expect(r).toMatchObject({
      categoryId: 'cat-transfer',
      categorySource: 'USER',
      isTransfer: true,
    })
  }
  expect(rows[3]!.categoryId).toBeNull()
  // The audit row can put every row back.
  expect(audits).toHaveLength(1)
  expect(audits[0]).toMatchObject({
    tool: 'bulk_recategorize',
    before: {
      rows: [
        { id: 'open', categoryId: null, isTransfer: false },
        { id: 'rule', categoryId: 'cat-food', categorySource: 'RULE' },
      ],
    },
    after: { categoryId: 'cat-transfer', updated: 2 },
  })
})

test('a write whose audit row fails is not kept', async () => {
  const rows = [row({ id: 't1' })]
  const { db } = ledger(rows)
  Object.assign(db.auditLog as object, {
    create: async () => {
      throw new Error('audit down')
    },
  })
  await expect(updateTransaction('u1', 't1', { excluded: true }, 'web')).rejects.toThrow(
    'audit down'
  )
  const plan = { categoryId: 'cat-food', isTransfer: false, ids: ['t1'] }
  await expect(applyBulkRecategorize('u1', plan, 'web')).rejects.toThrow('audit down')
  expect(rows[0]).toMatchObject({ isExcluded: false, categoryId: null })
})

test('a transaction can be excluded from the screen, never deleted', () => {
  const action = readFileSync('actions/finance/transactions.ts', 'utf8')
  expect(action).not.toMatch(/transaction\.delete/)
  const list = readFileSync('components/finance/transaction-list.tsx', 'utf8')
  expect(list).not.toContain('Delete')
  expect(list).toContain('Exclude')
})
