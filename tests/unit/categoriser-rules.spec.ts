import { test, expect } from '@playwright/test'
import { Prisma } from '@prisma/client'
import { categorizeTransactionsForPlaid } from '../../lib/plaid/categories'
import { fakeTables, type Row } from './helpers/fake-tables'

// Made-up rules and rows in memory. Without an AI key the pipeline is rules, then Plaid's label.
const savedKey = process.env.OPENROUTER_API_KEY
test.beforeEach(() => {
  delete process.env.OPENROUTER_API_KEY
})
test.afterEach(() => {
  if (savedKey !== undefined) process.env.OPENROUTER_API_KEY = savedKey
})

const rule = (id: string, pattern: string, categoryId: string, over: Row = {}): Row => ({
  id,
  userId: 'u1',
  pattern,
  field: 'MERCHANT',
  matchType: 'CONTAINS',
  categoryId,
  priority: 0,
  isActive: true,
  accountId: null,
  amountOp: null,
  amountValue: null,
  ...over,
})

function useRules(rules: Row[]) {
  const category = [
    { id: 'food', userId: 'u1', name: 'Groceries', type: 'PERSONAL', isActive: true },
    { id: 'rent', userId: 'u1', name: 'Rent', type: 'FIXED', isActive: true },
    { id: 'old', userId: 'u1', name: 'Old', type: 'PERSONAL', isActive: false },
  ]
  fakeTables(
    { category, categorizationRule: rules },
    { categorizationRule: (r) => ({ category: category.find((c) => c.id === r.categoryId) }) }
  )
}

const file = async (description: string, over: { accountId?: string; amount?: number } = {}) =>
  (await categorizeTransactionsForPlaid([{ description, amount: -10, ...over }], 'u1'))[0]

test('the stored rules file a row: highest priority first, and only the user’s own rules in use', async () => {
  useRules([
    rule('low', 'market', 'food', { priority: 1 }),
    rule('high', 'market hall', 'rent', { priority: 9 }),
    rule('off', 'bakery', 'food', { isActive: false }),
    rule('hidden', 'arcade', 'old'),
    rule('foreign', 'florist', 'food', { userId: 'u2' }),
  ])
  expect(await file('Market Hall 5')).toMatchObject({ categoryId: 'rent', categorySource: 'RULE' })
  expect(await file('Night market')).toMatchObject({ categoryId: 'food', categorySource: 'RULE' })
  for (const name of ['Bakery', 'Arcade', 'Florist']) {
    expect(await file(name), name).toMatchObject({ categoryId: null, categorySource: null })
  }
})

test('a rule for one account or amount files nothing else', async () => {
  useRules([
    rule('joint', 'e-transfer', 'rent', { accountId: 'joint' }),
    rule('exact', 'transfer out', 'food', {
      amountOp: 'EQ',
      amountValue: new Prisma.Decimal('-25'),
    }),
  ])
  expect(await file('E-transfer sent', { accountId: 'joint' })).toMatchObject({
    categoryId: 'rent',
  })
  expect(await file('E-transfer sent', { accountId: 'chq' })).toMatchObject({ categoryId: null })
  expect(await file('Transfer out', { amount: -25 })).toMatchObject({ categoryId: 'food' })
  expect(await file('Transfer out', { amount: -26 })).toMatchObject({ categoryId: null })
})
