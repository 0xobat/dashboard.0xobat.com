import { test, expect } from '@playwright/test'
import {
  categoryUpdateForModified,
  mayRecategoriseOnModify,
  splitModifiedForCategorising,
  categoriseModifiedRows,
  type CategoryResult,
} from '../../lib/plaid/sync-category'
import { categorizeWith, type CategorizeDeps } from '../../lib/plaid/categories'

// Made-up category ids.
const ruleResult: CategoryResult = {
  categoryId: 'cat-pay',
  categorySource: 'RULE',
  isTransfer: false,
}
const plaidResult: CategoryResult = {
  categoryId: 'cat-dining',
  categorySource: 'IMPORT',
  isTransfer: false,
}
const aiResult: CategoryResult = { categoryId: 'cat-fun', categorySource: 'AI', isTransfer: false }
const none: CategoryResult = { categoryId: null, categorySource: null, isTransfer: true }

test('a hand-set category is never touched by a Plaid update', () => {
  const userRow = { categoryId: 'cat-home', categorySource: 'USER' as const, isTransfer: false }
  expect(mayRecategoriseOnModify(userRow)).toBe(false)
  expect(categoryUpdateForModified(userRow, ruleResult)).toEqual({})
})

test('rule-filed and legacy unmarked rows are kept', () => {
  expect(mayRecategoriseOnModify({ categoryId: 'cat-home', categorySource: 'RULE' })).toBe(false)
  expect(mayRecategoriseOnModify({ categoryId: 'cat-home', categorySource: null })).toBe(false)
  for (const categorySource of ['RULE', null] as const) {
    const row = { categoryId: 'cat-home', categorySource, isTransfer: false }
    expect(categoryUpdateForModified(row, ruleResult)).toEqual({})
  }
})

test('an empty row takes any answer, with who filed it', () => {
  const empty = { categoryId: null, categorySource: null, isTransfer: false }
  expect(mayRecategoriseOnModify(empty)).toBe(true)
  expect(categoryUpdateForModified(empty, plaidResult)).toEqual(plaidResult)
  expect(categoryUpdateForModified(empty, aiResult)).toEqual(aiResult)
  // No answer leaves the row as it is (and keeps its transfer flag).
  expect(categoryUpdateForModified(empty, none)).toEqual({})
  expect(categoryUpdateForModified(empty, undefined)).toEqual({})
})

test('a guess never turns the transfer flag back on; a rule may', () => {
  const off = { categoryId: null, categorySource: null, isTransfer: false }
  const transfer = { categoryId: 'cat-transfer', isTransfer: true }
  expect(categoryUpdateForModified(off, { ...transfer, categorySource: 'IMPORT' })).toEqual({})
  expect(categoryUpdateForModified(off, { ...transfer, categorySource: 'AI' })).toEqual({})
  const ruled = { ...transfer, categorySource: 'RULE' as const }
  expect(categoryUpdateForModified(off, ruled)).toEqual(ruled)
  const guess = { ...transfer, categorySource: 'IMPORT' as const }
  expect(categoryUpdateForModified({ ...off, isTransfer: true }, guess)).toEqual(guess)
})

test("Plaid's or the AI's guess yields to a rule, not to another guess", () => {
  for (const source of ['IMPORT', 'AI'] as const) {
    const row = { categoryId: 'cat-home', categorySource: source, isTransfer: false }
    expect(mayRecategoriseOnModify(row)).toBe(true)
    expect(categoryUpdateForModified(row, ruleResult)).toEqual(ruleResult)
    expect(categoryUpdateForModified(row, plaidResult)).toEqual({})
    expect(categoryUpdateForModified(row, aiResult)).toEqual({})
  }
})

test('a modified batch asks the AI only for empty rows', () => {
  const rows = [
    { id: 'empty', categoryId: null, categorySource: null },
    { id: 'plaid', categoryId: 'c', categorySource: 'IMPORT' as const },
    { id: 'ai', categoryId: 'c', categorySource: 'AI' as const },
    { id: 'rule', categoryId: 'c', categorySource: 'RULE' as const },
    { id: 'user', categoryId: 'c', categorySource: 'USER' as const },
    { id: 'legacy', categoryId: 'c', categorySource: null },
  ]
  const { fill, ruleOnly } = splitModifiedForCategorising(rows)
  expect(fill.map((r) => r.id)).toEqual(['empty'])
  expect(ruleOnly.map((r) => r.id)).toEqual(['plaid', 'ai'])
})

// Made-up categories; Plaid's FOOD_AND_DRINK maps to "Restaurants & Bars".
const categories: CategorizeDeps['categories'] = [
  { id: 'cat-rest', name: 'Restaurants & Bars', type: 'PERSONAL', isActive: true },
  { id: 'cat-pay', name: 'Paychecks', type: 'INCOME', isActive: true },
  { id: 'cat-fun', name: 'Entertainment & Recreation', type: 'PERSONAL', isActive: true },
  { id: 'cat-transfer', name: 'Transfer', type: 'TRANSFER', isActive: true },
  { id: 'cat-rent', name: 'Rent', type: 'FIXED', isActive: true },
  { id: 'cat-card', name: 'Credit Card Payment', type: 'TRANSFER', isActive: true },
  { id: 'cat-invest', name: 'Investments', type: 'INVESTMENT', isActive: true },
]

function deps(ruleFor: Record<string, string>, aiFor: Record<string, string>) {
  const aiAsked: string[] = []
  const d: CategorizeDeps = {
    categories,
    applyRules: async (parsed) =>
      parsed.map((p) => ({ ...p, suggestedCategoryId: ruleFor[p.description] })),
    ai: async (parsed) =>
      parsed.map((p) => {
        aiAsked.push(p.description)
        return { categoryId: aiFor[p.description] ?? null }
      }),
  }
  return { d, aiAsked }
}

test('the categoriser marks each answer with who filed it', async () => {
  const { d, aiAsked } = deps({ ACME: 'cat-pay' }, { ARCADE: 'cat-fun' })
  const results = await categorizeWith(
    [
      { description: 'ACME', plaidCategory: 'FOOD_AND_DRINK' },
      { description: 'DINER', plaidCategory: 'FOOD_AND_DRINK' },
      { description: 'ARCADE' },
      { description: 'MYSTERY' },
      { description: 'SAVINGS', plaidCategory: 'TRANSFER_OUT' },
    ],
    d
  )
  expect(results).toEqual([
    { categoryId: 'cat-pay', categorySource: 'RULE', isTransfer: false },
    { categoryId: 'cat-rest', categorySource: 'IMPORT', isTransfer: false },
    { categoryId: 'cat-fun', categorySource: 'AI', isTransfer: false },
    { categoryId: null, categorySource: null, isTransfer: false },
    { categoryId: 'cat-transfer', categorySource: 'IMPORT', isTransfer: true },
  ])
  expect(aiAsked).toEqual(['ARCADE', 'MYSTERY'])
})

test('with the AI off, a row with no rule or Plaid match stays empty and the AI is not asked', async () => {
  const { d, aiAsked } = deps({}, { ARCADE: 'cat-fun' })
  const [row] = await categorizeWith([{ description: 'ARCADE' }], d, { ai: false })
  expect(row).toEqual({ categoryId: null, categorySource: null, isTransfer: false })
  expect(aiAsked).toEqual([])
})

test('modified rows: empty ones go to the AI, guesses only to rules, and one failure spares the other', async () => {
  const stored = [
    { plaidTransactionId: 'p-empty', accountId: 'acc', categoryId: null, categorySource: null },
    {
      plaidTransactionId: 'p-guess',
      accountId: 'acc',
      categoryId: 'c',
      categorySource: 'AI' as const,
    },
    {
      plaidTransactionId: 'p-user',
      accountId: 'acc',
      categoryId: 'c',
      categorySource: 'USER' as const,
    },
  ]
  const calls: Array<{ ai: boolean; descriptions: string[]; accounts: (string | undefined)[] }> = []
  const answers = await categoriseModifiedRows(
    stored,
    (id) => ({ description: id.toUpperCase() }),
    async (inputs, { ai }) => {
      calls.push({
        ai,
        descriptions: inputs.map((i) => i.description),
        accounts: inputs.map((i) => i.accountId),
      })
      if (ai) throw new Error('model down')
      return inputs.map(() => ruleResult)
    },
    () => {}
  )
  expect(calls.sort((a, b) => Number(a.ai) - Number(b.ai))).toEqual([
    { ai: false, descriptions: ['P-GUESS'], accounts: ['acc'] },
    { ai: true, descriptions: ['P-EMPTY'], accounts: ['acc'] },
  ])
  // The AI batch failed; the rule-only answer still came through.
  expect([...answers]).toEqual([['p-guess', ruleResult]])
})

test("a rule into a spending category outranks Plaid's transfer label; guesses and money-movement rules keep it", async () => {
  const { d } = deps(
    { RENT: 'cat-rent', CARD: 'cat-card', INVEST: 'cat-invest', MOVE: 'cat-transfer' },
    { GUESS: 'cat-fun' }
  )
  const results = await categorizeWith(
    [
      { description: 'RENT', plaidCategory: 'TRANSFER_OUT' },
      { description: 'CARD', plaidCategory: 'TRANSFER_OUT' },
      { description: 'INVEST', plaidCategory: 'TRANSFER_OUT' },
      { description: 'MOVE', plaidCategory: 'FOOD_AND_DRINK' },
      { description: 'GUESS', plaidCategory: 'TRANSFER_IN' },
    ],
    d
  )
  expect(results.map((r) => [r.categoryId, r.isTransfer])).toEqual([
    ['cat-rent', false],
    ['cat-card', true],
    ['cat-invest', true],
    ['cat-transfer', true],
    ['cat-transfer', true],
  ])
})
