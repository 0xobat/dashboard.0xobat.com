import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import {
  importLockKey,
  stageFiles,
  withImportLock,
  type ImportDb,
  type ParsedSource,
} from '../../../lib/import/pipeline'

// Synthetic accounts, categories and amounts only.
const d = (v: string) => new Prisma.Decimal(v)
const row = (date: string, amount: string, description: string, categoryName?: string) => ({
  sourceKey: 'key-1',
  date,
  amount: d(amount),
  description,
  originalDescription: description,
  pending: false,
  categoryName,
})

/**
 * A stand-in client: reads return fixed rows; writes land in a pending list
 * that `$transaction` commits only when its callback resolves (a rollback
 * drops them), the way Postgres does.
 */
function fakeDb(opts: { failCreateManyAt?: number; aliasSource?: string } = {}) {
  const committed = { batches: [] as unknown[], rows: [] as Record<string, unknown>[] }
  const sql: string[] = []
  let pending = { batches: [] as unknown[], rows: [] as Record<string, unknown>[] }
  let createManyCalls = 0
  let inTx = false
  const write = <T>(fn: () => T) => {
    if (!inTx) throw new Error('write outside a transaction')
    return fn()
  }
  const tx = {
    account: { findMany: async () => [{ id: 'acc-1', userId: 'u1', type: 'CHECKING' }] },
    accountAlias: {
      findMany: async () => [
        { source: opts.aliasSource ?? 'cibc_chequing', key: 'key-1', accountId: 'acc-1' },
      ],
    },
    category: {
      findMany: async () => [
        { id: 'cat-transfer', name: 'Transfer', type: 'TRANSFER', sortOrder: 0, isActive: true },
        { id: 'cat-food', name: 'Groceries', type: 'PERSONAL', sortOrder: 1, isActive: true },
      ],
    },
    categorizationRule: {
      findMany: async () => [
        {
          id: 'rule-1',
          categoryId: 'cat-transfer',
          field: 'MERCHANT',
          matchType: 'CONTAINS',
          pattern: 'move to savings',
          priority: 0,
          accountId: null,
          amountOp: null,
          amountValue: null,
        },
      ],
    },
    importBatch: {
      create: async ({ data }: { data: Record<string, unknown> }) =>
        write(() => {
          const batch = { id: `batch-${pending.batches.length + 1}`, ...data }
          pending.batches.push(batch)
          return batch
        }),
    },
    transaction: {
      createMany: async ({ data }: { data: Record<string, unknown>[] }) =>
        write(() => {
          createManyCalls++
          if (createManyCalls === opts.failCreateManyAt) throw new Error('insert failed')
          pending.rows.push(...data)
          return { count: data.length }
        }),
    },
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      sql.push(strings.join('?') + ' ' + JSON.stringify(values))
      return 1
    },
  }
  const db = {
    ...tx,
    $transaction: async <T>(fn: (t: typeof tx) => Promise<T>) => {
      inTx = true
      pending = { batches: [], rows: [] }
      try {
        const out = await fn(tx)
        committed.batches.push(...pending.batches)
        committed.rows.push(...pending.rows)
        return out
      } finally {
        inTx = false
      }
    },
  }
  return { db: db as unknown as ImportDb, committed, sql }
}

const cibc = (rows: ReturnType<typeof row>[]): ParsedSource => ({
  source: 'cibc_chequing',
  filename: 'cibc.csv',
  rows,
})

test('a failed insert leaves no batch or rows behind', async () => {
  const { db, committed } = fakeDb({ failCreateManyAt: 2 })
  // 1,500 rows: two createMany chunks, the second fails.
  const rows = Array.from({ length: 1500 }, (_, i) =>
    row(`2099-01-${String((i % 28) + 1).padStart(2, '0')}`, `-${i + 1}.00`, `Shop ${i}`)
  )
  await expect(stageFiles({ db, userId: 'u1', sources: [cibc(rows)] })).rejects.toThrow(
    'insert failed'
  )
  expect(committed.batches).toEqual([])
  expect(committed.rows).toEqual([])
})

test('a staged batch and its rows commit together', async () => {
  const { db, committed } = fakeDb()
  const { batches } = await stageFiles({
    db,
    userId: 'u1',
    sources: [cibc([row('2099-01-02', '-4.00', 'Corner shop')])],
  })
  expect(batches).toHaveLength(1)
  expect(committed.batches).toHaveLength(1)
  expect(committed.rows).toHaveLength(1)
})

test('a row a rule files under a transfer category is flagged as a transfer', async () => {
  const { db, committed } = fakeDb()
  await stageFiles({
    db,
    userId: 'u1',
    sources: [
      cibc([
        row('2099-01-02', '-100.00', 'Move to savings'),
        row('2099-01-03', '-4.00', 'Corner shop'),
      ]),
    ],
  })
  const byDescription = new Map(committed.rows.map((r) => [r.description, r]))
  expect(byDescription.get('Move to savings')).toMatchObject({
    categoryId: 'cat-transfer',
    isTransfer: true,
  })
  expect(byDescription.get('Corner shop')).toMatchObject({ categoryId: null, isTransfer: false })
})

test('a Monarch row filed under Transfer is flagged as a transfer', async () => {
  const { db, committed } = fakeDb({ aliasSource: 'monarch' })
  await stageFiles({
    db,
    userId: 'u1',
    sources: [
      {
        source: 'monarch',
        filename: 'monarch.csv',
        rows: [
          row('2099-01-02', '-50.00', 'Sent to brokerage', 'Transfer'),
          row('2099-01-03', '-9.00', 'Bakery', 'Groceries'),
        ],
      },
    ],
  })
  const byDescription = new Map(committed.rows.map((r) => [r.description, r]))
  expect(byDescription.get('Sent to brokerage')).toMatchObject({
    categoryId: 'cat-transfer',
    isTransfer: true,
  })
  expect(byDescription.get('Bakery')).toMatchObject({ categoryId: 'cat-food', isTransfer: false })
})

test('uploads take the per-user import lock before anything else', async () => {
  const { db, sql } = fakeDb()
  let ranAfterLock = false
  await withImportLock(db as never, 'u1', async () => {
    ranAfterLock = sql.length === 1
  })
  expect(ranAfterLock).toBe(true)
  expect(sql[0]).toContain('pg_advisory_xact_lock')
  expect(sql[0]).toContain(importLockKey('u1'))
})
