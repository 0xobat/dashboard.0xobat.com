import { test, expect } from '@playwright/test'
import { Prisma, type PrismaClient } from '@prisma/client'
import { keepPlaidWhere, settleImport, type ReplacePlan } from '../../../lib/import/replace'

// Synthetic account and batch ids, dates and amounts only.

interface Row {
  id: string
  accountId: string
  date: string
  batch: string | null
  categoryId?: string
  categorySource?: 'USER' | 'RULE'
  description?: string
}

/** An audit row of a hand edit to one transaction. */
interface Edit {
  entityId: string
  before: object
  after: object
}

/**
 * A stand-in ledger: transactions and import batches in memory. It knows only
 * the query shapes the replacement uses. Every write outside `$transaction`
 * throws, and a transaction that throws puts both tables back.
 */
function fakeDb(rows: Row[], batches: Record<string, string>, audit: Edit[]) {
  const events: string[] = []
  let inTx = false
  const write = (name: string) => {
    if (!inTx) throw new Error(`${name} outside a transaction`)
    events.push(name)
  }
  type Where = Record<string, unknown>
  const matches = (row: Row, where: Where): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === 'OR') return (cond as Where[]).some((w) => matches(row, w))
      if (key === 'AND') return (cond as Where[]).every((w) => matches(row, w))
      if (key === 'NOT') return !matches(row, cond as Where)
      if (key === 'userId') return cond === 'u1'
      if (key === 'source') return (row.batch === null ? 'PLAID' : 'CSV') === cond
      if (key === 'notes' || key === 'descriptionEdited' || key === 'isExcluded') return false
      const value =
        key === 'importBatchId'
          ? row.batch
          : key === 'date'
            ? Date.parse(`${row.date}T00:00:00Z`)
            : (row[key as 'id' | 'accountId' | 'categoryId' | 'categorySource'] ?? null)
      if (cond === null || typeof cond !== 'object') return value === cond
      return Object.entries(cond as Where).every(([op, arg]) => {
        if (op === 'in') return (arg as unknown[]).includes(value)
        // As in SQL: a null is never "not in" a list.
        if (op === 'notIn') return value !== null && !(arg as unknown[]).includes(value)
        if (op === 'not') return value !== arg
        const n = (arg as Date).getTime()
        if (op === 'gt') return (value as number) > n
        if (op === 'gte') return (value as number) >= n
        if (op === 'lte') return (value as number) <= n
        throw new Error(`fake db: unsupported operator ${op}`)
      })
    })
  const find = (where: Where) => rows.filter((r) => matches(r, where))
  const tx = {
    transaction: {
      groupBy: async ({ where }: { where: Where }) =>
        find(where).map((r) => ({
          accountId: r.accountId,
          date: new Date(`${r.date}T00:00:00Z`),
        })),
      count: async ({ where }: { where: Where }) => find(where).length,
      findMany: async ({ where }: { where: Where }) =>
        find(where).map((r) => ({
          id: r.id,
          date: new Date(`${r.date}T00:00:00Z`),
          amount: new Prisma.Decimal('-10'),
          description: r.description ?? r.id,
          originalDescription: null,
        })),
      deleteMany: async ({ where }: { where: Where }) => {
        write('transaction.deleteMany')
        const gone = new Set(find(where))
        rows.splice(0, rows.length, ...rows.filter((r) => !gone.has(r)))
        return { count: gone.size }
      },
    },
    auditLog: { findMany: async () => audit },
    importBatch: {
      deleteMany: async ({ where }: { where: { id: { in?: string[]; notIn?: string[] } } }) => {
        write('importBatch.deleteMany')
        for (const id of Object.keys(batches)) {
          if (where.id.in?.includes(id) || (where.id.notIn && !where.id.notIn.includes(id))) {
            delete batches[id]
          }
        }
        return { count: 0 }
      },
      updateMany: async ({ where }: { where: { id: string; status: string } }) => {
        write('importBatch.updateMany')
        if (batches[where.id] !== where.status) return { count: 0 }
        batches[where.id] = 'PUBLISHED'
        return { count: 1 }
      },
    },
    account: {
      update: async ({ where }: { where: { id: string } }) => write(`cutover:${where.id}`),
    },
  }
  const db = {
    ...tx,
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => {
      const before = { rows: rows.map((r) => ({ ...r })), batches: { ...batches } }
      inTx = true
      try {
        return await fn(tx)
      } catch (error) {
        rows.splice(0, rows.length, ...before.rows)
        for (const id of Object.keys(batches)) delete batches[id]
        Object.assign(batches, before.batches)
        throw error
      } finally {
        inTx = false
      }
    },
  }
  return { db: db as unknown as PrismaClient, events }
}

/** An old published import, a live row before and after the cutover, and a new staged batch. */
function ledger(over: { old?: Row[]; staged?: Row[]; audit?: Edit[] } = {}) {
  const rows: Row[] = [
    ...(over.old ?? [
      { id: 'old-1', accountId: 'chq', date: '2026-01-05', batch: 'b-old' },
      { id: 'old-2', accountId: 'chq', date: '2026-02-05', batch: 'b-old' },
    ]),
    { id: 'live-before', accountId: 'chq', date: '2026-02-10', batch: null },
    { id: 'live-after', accountId: 'chq', date: '2026-03-20', batch: null },
    ...(over.staged ?? [
      { id: 'new-1', accountId: 'chq', date: '2026-01-05', batch: 'b-new' },
      { id: 'new-2', accountId: 'chq', date: '2026-02-05', batch: 'b-new' },
      { id: 'new-3', accountId: 'chq', date: '2026-02-28', batch: 'b-new' },
    ]),
  ]
  const batches: Record<string, string> = { 'b-old': 'PUBLISHED', 'b-new': 'STAGED' }
  return { rows, batches, ...fakeDb(rows, batches, over.audit ?? []) }
}

const ids = (rows: Row[]) => rows.map((r) => r.id).sort()
const BEFORE = ['live-after', 'live-before', 'old-1', 'old-2']

const settle = (
  db: PrismaClient,
  over: Partial<Parameters<typeof settleImport>[1]> & { seen?: ReplacePlan[] } = {}
) =>
  settleImport(db, {
    userId: 'u1',
    newBatchIds: ['b-new'],
    cutover: new Map([['chq', '2026-02-28']]),
    publish: true,
    publishDespiteFailures: false,
    check: async (plan) => {
      over.seen?.push(plan)
      return []
    },
    ...over,
  })

test('a run without --publish checks the import and leaves the ledger as it was', async () => {
  const { db, rows, batches, events } = ledger()
  const seen: ReplacePlan[] = []
  const result = await settle(db, { publish: false, seen })
  expect(result).toEqual({ status: 'preview', failed: [] })
  // The report still says what publishing would remove.
  expect(seen[0]).toMatchObject({ deleted: 3, keptPlaid: 1, uncovered: [] })
  expect(ids(rows)).toEqual(BEFORE)
  // Nothing is left staged: publishing it later would count every row twice.
  expect(batches).toEqual({ 'b-old': 'PUBLISHED' })
  expect(events.filter((e) => e.startsWith('cutover'))).toEqual([])
})

test('a failed check stops the run before anything is deleted', async () => {
  const { db, rows, batches } = ledger()
  const result = await settle(db, { check: async () => ['1 reconciliation (CIBC)'] })
  expect(result).toEqual({ status: 'checks-failed', failed: ['1 reconciliation (CIBC)'] })
  expect(ids(rows)).toEqual(BEFORE)
  expect(batches).toEqual({ 'b-old': 'PUBLISHED' })
})

test('the checks run while the old ledger is still whole', async () => {
  const { db, rows } = ledger()
  let during: string[] = []
  await settle(db, {
    check: async () => {
      during = ids(rows)
      return []
    },
  })
  expect(during).toEqual([...BEFORE, 'new-1', 'new-2', 'new-3'].sort())
})

test('a check that throws leaves the old ledger and no staged batch', async () => {
  const { db, rows, batches } = ledger()
  await expect(
    settle(db, {
      check: async () => {
        throw new Error('report could not be written')
      },
    })
  ).rejects.toThrow('report could not be written')
  expect(ids(rows)).toEqual(BEFORE)
  expect(batches).toEqual({ 'b-old': 'PUBLISHED' })
})

test('passing checks replace, set the cutovers and publish together', async () => {
  const { db, rows, batches, events } = ledger()
  expect(await settle(db)).toEqual({ status: 'published', failed: [] })
  expect(ids(rows)).toEqual(['live-after', 'new-1', 'new-2', 'new-3'])
  expect(batches).toEqual({ 'b-new': 'PUBLISHED' })
  expect(events).toContain('cutover:chq')
})

test('a publish that fails puts the old ledger back', async () => {
  const { db, rows, batches } = ledger()
  batches['b-new'] = 'DISCARDED'
  await expect(settle(db)).rejects.toThrow(/not staged/)
  expect(ids(rows)).toEqual(expect.arrayContaining(BEFORE))
  expect(batches['b-old']).toBe('PUBLISHED')
})

test('an accepted failure publishes only when that is asked for', async () => {
  const { db, rows } = ledger()
  const result = await settle(db, {
    publishDespiteFailures: true,
    check: async () => ['3 completeness'],
  })
  expect(result).toEqual({ status: 'published', failed: ['3 completeness'] })
  expect(ids(rows)).toEqual(['live-after', 'new-1', 'new-2', 'new-3'])
})

test('an account whose export is missing is refused even despite failures', async () => {
  const { db, rows, batches, events } = ledger({
    old: [
      { id: 'old-1', accountId: 'chq', date: '2026-01-05', batch: 'b-old' },
      { id: 'old-2', accountId: 'visa', date: '2026-01-06', batch: 'b-old' },
    ],
  })
  const result = await settle(db, { publishDespiteFailures: true })
  expect(result).toEqual({ status: 'refused', uncovered: ['visa'] })
  expect(ids(rows)).toEqual(['live-after', 'live-before', 'old-1', 'old-2'])
  expect(batches).toEqual({ 'b-old': 'PUBLISHED' })
  expect(events.filter((e) => e.startsWith('cutover'))).toEqual([])
})

test('the plan names months the new export lacks and hand edits it would lose', async () => {
  const { db } = ledger({
    old: [
      {
        id: 'old-1',
        accountId: 'chq',
        date: '2025-11-05',
        batch: 'b-old',
        categoryId: 'food',
        categorySource: 'USER',
      },
      { id: 'old-2', accountId: 'chq', date: '2026-01-05', batch: 'b-old' },
    ],
  })
  const seen: ReplacePlan[] = []
  await settle(db, { publish: false, seen })
  expect(seen[0]).toMatchObject({
    gaps: [{ accountId: 'chq', months: ['2025-11'] }],
    handEdited: 1,
  })
})

test('live Plaid rows the export does not cover are gaps too', async () => {
  // Only Plaid rows before: the export's file starts after them.
  const { db } = ledger({
    old: [
      { id: 'live-1', accountId: 'chq', date: '2025-12-05', batch: null },
      { id: 'live-2', accountId: 'chq', date: '2026-01-05', batch: null },
    ],
    staged: [
      { id: 'new-1', accountId: 'chq', date: '2026-02-20', batch: 'b-new' },
      { id: 'new-2', accountId: 'chq', date: '2026-02-28', batch: 'b-new' },
    ],
  })
  const seen: ReplacePlan[] = []
  await settle(db, { publish: false, seen })
  // live-before (2026-02-10) goes as well; live-after is kept, so March is no gap.
  expect(seen[0]).toMatchObject({
    deleted: 3,
    gaps: [{ accountId: 'chq', months: ['2025-12', '2026-01', '2026-02'] }],
  })
})

test('an account whose live rows would go with nothing staged is refused', async () => {
  const { db, rows } = ledger()
  rows.push({ id: 'visa-live', accountId: 'visa', date: '2026-01-06', batch: null })
  const cutover = new Map([
    ['chq', '2026-02-28'],
    ['visa', '2026-01-31'],
  ])
  const result = await settle(db, { cutover, publishDespiteFailures: true })
  expect(result).toEqual({ status: 'refused', uncovered: ['visa'] })
  expect(ids(rows)).toEqual([...BEFORE, 'visa-live'].sort())
})

test('the plan counts hand edits that left no USER marker', async () => {
  const day = { accountId: 'chq', date: '2026-01-05', batch: 'b-old' }
  const cleared = (entityId: string): Edit => ({
    entityId,
    before: { categoryId: 'food', categorySource: 'RULE', isTransfer: false },
    after: { categoryId: null, categorySource: null },
  })
  const { db } = ledger({
    old: [
      { id: 'unmarked', ...day, categoryId: 'food' },
      { id: 'cleared', ...day },
      { id: 'transfer-off', ...day },
      { id: 'transfer-on-uncategorised', ...day },
      // Not hand edits, or no longer on the row.
      { id: 'by-rule', ...day, categoryId: 'food', categorySource: 'RULE' },
      { id: 'cleared-then-ruled', ...day, categoryId: 'food', categorySource: 'RULE' },
      { id: 'never-filed', ...day },
      { id: 'notes-only', ...day },
    ],
    audit: [
      cleared('cleared'),
      cleared('cleared'),
      cleared('cleared-then-ruled'),
      {
        entityId: 'transfer-off',
        before: { categoryId: 'transfer', categorySource: 'USER', isTransfer: true },
        after: { categoryId: null, categorySource: null, isTransfer: false },
      },
      {
        entityId: 'transfer-on-uncategorised',
        before: { categoryId: null, categorySource: null, isTransfer: false },
        after: { categoryId: null, categorySource: null, isTransfer: true },
      },
      {
        entityId: 'notes-only',
        before: { categoryId: null, categorySource: null, isTransfer: false, notes: 'x' },
        after: { categoryId: null, categorySource: null, isTransfer: false, notes: null },
      },
    ],
  })
  const seen: ReplacePlan[] = []
  await settle(db, { publish: false, seen })
  expect(seen[0]!.handEdited).toBe(4)
})

test('a live row that echoes a new imported row goes with the replacement', async () => {
  const { db, rows } = ledger({
    staged: [
      { id: 'new-1', accountId: 'chq', date: '2026-01-05', batch: 'b-new' },
      { id: 'new-2', accountId: 'chq', date: '2026-02-27', batch: 'b-new', description: 'Bakery' },
    ],
  })
  rows.push({
    id: 'echo',
    accountId: 'chq',
    date: '2026-03-01',
    batch: null,
    description: 'Bakery',
  })
  const seen: ReplacePlan[] = []
  await settle(db, { seen })
  expect(seen[0]!.echoIds).toEqual(['echo'])
  expect(ids(rows)).toEqual(['live-after', 'new-1', 'new-2'])
})

test('live Plaid rows are kept off cutover accounts or after the cutover', () => {
  expect(keepPlaidWhere(new Map([['acc-1', '2026-10-31']]))).toEqual({
    importBatchId: null,
    source: 'PLAID',
    OR: [
      { accountId: { notIn: ['acc-1'] } },
      { accountId: 'acc-1', date: { gt: new Date('2026-10-31T00:00:00Z') } },
    ],
  })
})
