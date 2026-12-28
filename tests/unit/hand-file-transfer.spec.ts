import { test, expect } from '@playwright/test'
import { prisma } from '../../lib/prisma'
import {
  applyBulkRecategorize,
  planBulkRecategorize,
  recategorizeTransaction,
  updateTransaction,
} from '../../lib/finance/mutations'

// Made-up ids. The Prisma calls the mutations make are stubbed: nothing connects.
const categories = [
  { id: 'cat-transfer', name: 'Transfer', type: 'TRANSFER' },
  { id: 'cat-card', name: 'Credit Card Payment', type: 'TRANSFER' },
  { id: 'cat-invest', name: 'Investments', type: 'INVESTMENT' },
  { id: 'cat-food', name: 'Groceries', type: 'PERSONAL' },
]

const real: Record<string, unknown> = {}
let written: Record<string, unknown>[] = []

test.beforeEach(() => {
  written = []
  const byWhere = ({ where }: { where: { id: string } }) =>
    categories.find((c) => c.id === where.id) ?? null
  const save = async ({ data }: { data: Record<string, unknown> }) => {
    written.push(data)
    return { ...data, count: 1 }
  }
  const stub: Record<string, unknown> = {
    category: {
      findFirst: async (a: Parameters<typeof byWhere>[0]) => byWhere(a),
    },
    transaction: {
      findFirst: async () => ({ categoryId: null, categorySource: null, isTransfer: false }),
      findMany: async () => [{ id: 't1' }],
      update: save,
      updateMany: save,
    },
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

/** The flag each way of filing by hand writes for a category. */
async function flagsFor(categoryId: string) {
  await recategorizeTransaction('u1', 't1', categoryId, 'web')
  await updateTransaction('u1', 't1', { categoryId }, 'web')
  const planned = await planBulkRecategorize('u1', { ids: ['t1'] }, categoryId)
  if (!planned.ok) throw new Error(planned.error)
  await applyBulkRecategorize('u1', planned.plan, 'web')
  expect(written.map((w) => w.categoryId)).toEqual([categoryId, categoryId, categoryId])
  return written.map((w) => w.isTransfer)
}

test('filing by hand under any transfer category marks the row a transfer', async () => {
  expect(await flagsFor('cat-card')).toEqual([true, true, true])
})

test('filing by hand under Transfer still marks the row a transfer', async () => {
  expect(await flagsFor('cat-transfer')).toEqual([true, true, true])
})

test('filing by hand under spending or investments clears the transfer flag', async () => {
  expect(await flagsFor('cat-food')).toEqual([false, false, false])
  written = []
  expect(await flagsFor('cat-invest')).toEqual([false, false, false])
})

test('clearing the category leaves the transfer flag alone; an unknown one is refused', async () => {
  await recategorizeTransaction('u1', 't1', null, 'web')
  await updateTransaction('u1', 't1', { categoryId: null }, 'web')
  expect(written.map((w) => 'isTransfer' in w)).toEqual([false, false])
  expect(await updateTransaction('u1', 't1', { categoryId: 'nope' }, 'web')).toMatchObject({
    ok: false,
    code: 'CATEGORY_NOT_FOUND',
  })
})
